import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { SavedSummarySource } from '../../diseaseHypotheses/savedSummaries';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { decodeSavedDailyReport } from '../../storage/dailyReportSavedDecode';
import { savedReportAccessWithdrawn } from '../../storage/savedReportDisplayAccess';
import { reportSourceEdited } from '../../storage/savedReportSourceEdits';
import { decodeSavedSymptomSummary } from '../../storage/symptomSummaryStorageCodec';
import { visibleSummary } from '../../storage/symptomSummaryQuarantine';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';
import { fingerprint } from './evidenceUtils';
import {
  dailyReportArtifactTitle,
  savedSummaryMetadata,
} from './savedSummaryMetadata';

const missing = { status: 'missing' } as const;
const unavailable = { status: 'unavailable' } as const;

/** Opens an earlier AI result that a saved report was built on, as it was
 * saved. Current sources are not read: only a hidden, removed or deleted
 * result is missing. Its own links are left out because none of them was
 * registered for this view. Returns undefined for other source kinds. */
export async function openSavedGeneratedParent(
  source: Pick<SavedSummarySource, 'reference'> & {
    readonly kind?: string;
    readonly id?: string;
  },
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  signal: AbortSignal,
): Promise<EvidenceSourceReadResult | undefined> {
  if (!source.id) return;
  const owner =
    source.kind === 'generated_summary'
      ? await data.summaryArtifactDiscovery?.(registry)
      : source.kind === 'generated_conversation'
        ? await data.conversationArtifactDiscovery?.(registry)
        : undefined;
  if (signal.aborted) return unavailable;
  const opened = await owner?.openSaved?.(source.id);
  return signal.aborted ? unavailable : opened;
}

export async function openSavedConversationParent(
  input: {
    readonly database: SqlDatabase;
    readonly storage: Pick<
      ReturnType<typeof createConversationArtifactStorage>,
      'readSessionPresentationMany'
    >;
  },
  id: string,
): Promise<EvidenceSourceReadResult> {
  const { rows } = await input.database.execute(
    `SELECT a.session_id, s.version, json_extract(a.result_json, '$.providerId') AS provider,
       json_extract(a.result_json, '$.modelId') AS model
     FROM conversation_artifacts a JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
     JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
     WHERE a.id = ? AND json_valid(a.result_json)`,
    [id],
  );
  const owner = rows[0];
  if (
    typeof owner?.session_id !== 'string' ||
    typeof owner.version !== 'number' ||
    typeof owner.provider !== 'string' ||
    typeof owner.model !== 'string'
  )
    return missing;
  const [shown] = await input.storage.readSessionPresentationMany(
    owner.session_id,
    owner.version,
    [id],
  );
  if (
    !shown ||
    shown.answer === undefined ||
    (await readOnce(input.database, tx => savedReportAccessWithdrawn(tx, id)))
  )
    return missing;
  return {
    status: 'available',
    document: {
      sourceKind: 'generated_artifact',
      metadata: {
        type: 'conversation_turn',
        id,
        originFeature: 'record_conversation',
        originSession: owner.session_id,
        createdAt: shown.createdAt,
        eventTime: null,
        revision: fingerprint([shown.question, shown.answer]),
        providerId: owner.provider,
        modelId: owner.model,
        completion: shown.status,
        review: 'unreviewed',
      },
      conversation: { question: shown.question, answer: shown.answer },
      sources: [],
      sourceStatus: 'unknown',
    },
  };
}

export async function openSavedSummaryParent(
  database: SqlDatabase,
  id: string,
): Promise<EvidenceSourceReadResult> {
  const row = await readOnce(
    database,
    async tx =>
      (
        await tx.execute(
          `SELECT r.result_json, d.identity_key FROM symptom_summary_runs r
           LEFT JOIN daily_report_revisions d ON d.run_id = r.id
           WHERE r.id = ? AND (${visibleSummary})
             AND (d.run_id IS NULL OR EXISTS (SELECT 1 FROM daily_report_heads h WHERE h.identity_key = d.identity_key AND h.deleted = 0))
             AND (NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries i WHERE i.id = r.id)
               OR ${reportSourceEdited('generated_summary', 'r.id')})`,
          [id],
        )
      ).rows[0],
  );
  if (typeof row?.result_json !== 'string') return missing;
  const saved =
    row.identity_key == null
      ? standalone(row.result_json)
      : daily(id, row.result_json, row.identity_key);
  return saved
    ? {
        status: 'available',
        document: {
          sourceKind: 'generated_artifact',
          ...saved,
          sourceStatus: 'unknown',
        },
      }
    : unavailable;
}

const withoutLinks = { supportingEvidence: [], contraryEvidence: [] };

function standalone(serialized: string) {
  const saved = decodeSavedSymptomSummary(serialized);
  return (
    saved && {
      metadata: savedSummaryMetadata(saved),
      analysis: {
        ...(saved.analysis.presentation && {
          presentation: saved.analysis.presentation,
        }),
        hypotheses: saved.analysis.hypotheses.map(section => ({
          ...section,
          ...withoutLinks,
        })),
      },
    }
  );
}

function daily(id: string, serialized: string, identityKey: unknown) {
  const saved = decodeSavedDailyReport(JSON.parse(serialized), identityKey);
  if (!saved) return null;
  const { context, report } = saved.checked;
  return {
    metadata: {
      type: 'daily_report' as const,
      id,
      originFeature: 'daily_report',
      originSession: null,
      createdAt: report.generatedAt,
      eventTime: context.interval.fromInclusive,
      revision: fingerprint(serialized),
      providerId: context.provider.providerId,
      modelId: context.provider.modelId,
      completion: 'complete' as const,
      review: 'unreviewed' as const,
    },
    analysis: {
      hypotheses: [
        {
          title: dailyReportArtifactTitle(context.identity),
          summary: [
            ...report.observations.map(claim => claim.text),
            ...report.supportedContext.map(claim => claim.text),
            ...report.followUpQuestions,
          ].join('\n'),
          ...withoutLinks,
          uncertainty: '',
          missingData: [],
        },
      ],
    },
  };
}

/** One read on the owning connection. */
async function readOnce<T>(
  database: SqlDatabase,
  read: (tx: SqlExecutor) => Promise<T>,
) {
  let result!: T;
  await database.transaction(async tx => {
    result = await read(tx);
  });
  return result;
}
