import { rememberSavedReport } from './savedReportIdentity';
import { summaryCatalogRevisions } from './summaryCatalogRevisions';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type {
  HealthSummaryReference,
  HealthSummaryResult,
} from '../ragConversation/healthSummary';
import {
  fingerprint,
  stableJson,
} from '../aiFeatures/integration/evidenceUtils';
import {
  isPeriodSummarySource,
  projectSavedSymptomSummaryAnalysis,
  type SavedSymptomSummary,
} from '../diseaseHypotheses/savedSummaries';
import {
  healthSummaryEvidenceCount,
  parseHealthSummaryReference,
} from '../ragConversation/healthSummary';
import { projectSavedArchivedCitations } from '../ragConversation/savedArchivedCitations';
import * as documents from '../generatedReports/medicalDocumentReportDisplay';
import { completeSummaryDeletion } from './summaryDeletionPolicy';
import { visibleSummary } from './symptomSummaryQuarantine';
import { decodeSavedSymptomSummary } from './symptomSummaryStorageCodec';
import { standaloneSavedBodyAdmission } from './savedReportBodyAdmission';

export type ArchivedHealthSummaryOwner = {
  readonly conversationId: string;
  readonly reference: HealthSummaryReference;
  readonly providerId: unknown;
  readonly modelId: unknown;
  readonly modern?: boolean;
};

export function archivedHealthSummaryOwner(
  conversationId: string,
  value: Record<string, unknown>,
): ArchivedHealthSummaryOwner | undefined {
  if (value.status !== 'complete') return;
  const reference = parseHealthSummaryReference(value.healthSummary);
  if (reference)
    return {
      conversationId,
      reference,
      providerId: value.providerId,
      modelId: value.modelId,
    };
}

/** Load only the matching authoritative saved summaries inside the admitted archive transaction. */
async function readOwnedArchivedSummaries(
  tx: SqlExecutor,
  owners: readonly ArchivedHealthSummaryOwner[],
  unavailable?: Set<string>,
) {
  const results = new Map<
    string,
    { summary: SavedSymptomSummary; sourceChanged: boolean; revision?: number }
  >();
  if (!owners.length) return results;
  const schema = await tx.execute(
    `SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='${summaryCatalogRevisions}') AS versioned,
       EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='saved_report_source_edits') AS source_receipts,
       EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='standalone_summary_body_receipts') AS body_receipts
     FROM sqlite_master WHERE type = 'table' AND name = 'summary_period_policy'`,
  );
  // Do not start summary migration or a legacy recheck merely to draw chat.
  if (!schema.rows.length) {
    for (const owner of owners)
      if (owner.modern) unavailable?.add(owner.conversationId);
    return results;
  }
  // An unverified period, unknown inputs or a pending symptom deletion keep the
  // text on display as an out-of-date summary, which starts no new use.
  const admitted = standaloneSavedBodyAdmission(
    schema.rows[0]?.source_receipts === 1,
    schema.rows[0]?.body_receipts === 1,
  );
  const { rows } = await tx.execute(
    `SELECT i.value AS id, r.result_json, (r.id IS NOT NULL OR p.summary_id IS NOT NULL OR EXISTS(SELECT 1 FROM conversation_invalid_summaries x WHERE x.id=i.value)) AS known, (p.summary_id IS NOT NULL AND (${admitted})) AS body_admitted,
     ${schema.rows[0]?.versioned === 1 ? `COALESCE((SELECT revision FROM ${summaryCatalogRevisions} WHERE summary_id=r.id),0)` : 'NULL'} AS revision,
     (p.status <> 'current' OR NOT ${completeSummaryDeletion} OR NOT (${visibleSummary})
       OR EXISTS (SELECT 1 FROM conversation_invalid_summaries x WHERE x.id = r.id)) AS source_changed
     FROM json_each(?) i
     LEFT JOIN symptom_summary_runs r ON r.id = i.value
     LEFT JOIN summary_period_policy p ON p.summary_id = i.value`,
    [
      JSON.stringify([
        ...new Set(owners.map(owner => owner.reference.summaryId)),
      ]),
    ],
  );
  const saved = new Map(
    rows.map(row => [
      row.id,
      {
        summary: decodeSavedSymptomSummary(row.result_json),
        known: row.known === 1,
        admitted: row.body_admitted === 1,
        revision: typeof row.revision === 'number' ? row.revision : undefined,
        sourceChanged: row.source_changed === 1,
      },
    ]),
  );
  for (const owner of owners) {
    const { reference } = owner;
    const record = saved.get(reference.summaryId);
    const summary = record?.summary;
    const deny = () => {
      if (record?.known || owner.modern) unavailable?.add(owner.conversationId);
    };
    if (
      !summary ||
      summary.id !== reference.summaryId ||
      summary.providerId !== owner.providerId ||
      summary.modelId !== owner.modelId ||
      summary.analysis.presentation !== 'symptom_summary' ||
      !record.admitted
    ) {
      deny();
      continue;
    }
    const matchingWindow = stableJson(reference.window);
    const periods = summary.sources.filter(isPeriodSummarySource);
    if (
      !periods.length ||
      periods.some(source => stableJson(source.scope.window) !== matchingWindow)
    ) {
      deny();
      continue;
    }
    results.set(owner.conversationId, {
      summary,
      sourceChanged: record.sourceChanged,
      revision: record.revision,
    });
  }
  return results;
}

const sectionReferences = (
  section: SavedSymptomSummary['analysis']['hypotheses'][number],
) => [...section.supportingEvidence, ...section.contraryEvidence];

/** Project previously admitted text and inert section chips; no sources or aliases leave storage. */
export async function readArchivedHealthSummaryPresentation(
  tx: SqlExecutor,
  owners: readonly ArchivedHealthSummaryOwner[],
  database?: SqlDatabase,
  unavailable?: Set<string>,
) {
  const saved = await readOwnedArchivedSummaries(tx, owners, unavailable);
  const results = new Map<string, HealthSummaryResult>();
  for (const { conversationId, reference } of owners) {
    const record = saved.get(conversationId);
    if (!record) continue;
    const { summary, sourceChanged } = record;
    const { analysis } = summary;
    // Stored with the summary at save time; never re-read from evidence rows.
    const savedDocuments = documents.parseSavedMedicalDocumentContext(
      summary.medicalDocuments,
    );
    const documentNotices =
      documents.savedMedicalDocumentNotices(savedDocuments);
    let offset = 0;
    const archivedSectionCitations = analysis.hypotheses.map(section => {
      const refs = sectionReferences(section);
      const metadata = projectSavedArchivedCitations(
        refs,
        documents.savedMedicalDocumentLabel(savedDocuments),
      ).map(citation => ({ ...citation, ordinal: citation.ordinal + offset }));
      offset += refs.length;
      return metadata;
    });
    const body: HealthSummaryResult = {
      reference,
      archivedSectionCitations,
      archivedSectionEvidenceCounts: analysis.hypotheses.map(
        healthSummaryEvidenceCount,
      ),
      archivedSummaryRevision: fingerprint(summary),
      analysis: projectSavedSymptomSummaryAnalysis(summary, {
        includeEvidence: false,
        savedSummaryExtras: {
          ...(sourceChanged ? { sourceChanged: true } : {}),
          ...(documentNotices.length ? { documentNotices } : {}),
        },
      }),
    };
    if (database && record.revision !== undefined)
      rememberSavedReport(body, {
        database,
        id: summary.id,
        createdAt: summary.createdAt,
        kind: 'health_summary',
        version: String(record.revision),
      });
    results.set(conversationId, body);
  }
  return results;
}

/** A pressed ordinal selects one exact source from the saved summary, not a live alias. */
export async function selectArchivedHealthSummaryCitation(
  tx: SqlExecutor,
  owner: ArchivedHealthSummaryOwner,
  ordinal: number,
  revision: string,
) {
  if (!Number.isSafeInteger(ordinal) || ordinal < 0) return null;
  const summary = (await readOwnedArchivedSummaries(tx, [owner])).get(
    owner.conversationId,
  )?.summary;
  if (!summary || fingerprint(summary) !== revision) return null;
  const selected =
    summary.analysis.hypotheses.flatMap(sectionReferences)[ordinal];
  if (!selected) return null;
  const key = stableJson(selected);
  const matches = summary.sources.filter(
    source =>
      source.reference.evidenceId === selected.evidenceId &&
      source.reference.sourceId === selected.sourceId &&
      stableJson(source.reference) === key,
  );
  return matches.length === 1 ? matches[0]! : null;
}
