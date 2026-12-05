import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { readMedicalDocumentCitationTitles } from '../../generatedReports/medicalDocumentCitationTitles';
import { readMedicalDocumentNotices } from '../../generatedReports/medicalDocumentNotices';
import type { HealthSummaryResult } from '../../ragConversation/healthSummary';
import { decodeSavedSymptomSummary } from '../../storage/symptomSummaryStorageCodec';

export type OverviewSummaryDocuments = {
  /** The document source label of each saved section reference, by ordinal. */
  readonly labels: readonly (string | undefined)[];
  readonly notices: readonly string[];
};

/**
 * At a Glance only: names the imported documents behind an exact saved
 * summary and the current documents it does not reflect. Conversation
 * history keeps its archive-only read and never reaches evidence rows.
 */
export async function readOverviewSummaryDocuments(
  tx: SqlExecutor,
  result: HealthSummaryResult,
): Promise<OverviewSummaryDocuments | undefined> {
  const { rows } = await tx.execute(
    'SELECT result_json FROM symptom_summary_runs WHERE id = ?',
    [result.reference.summaryId],
  );
  const summary = decodeSavedSymptomSummary(rows[0]?.result_json);
  // Only the exact summary already admitted for display.
  if (!summary || fingerprint(summary) !== result.archivedSummaryRevision)
    return;
  const title = await readMedicalDocumentCitationTitles(tx, summary.sources);
  return {
    labels: summary.analysis.hypotheses
      .flatMap(section => [
        ...section.supportingEvidence,
        ...section.contraryEvidence,
      ])
      .map(title),
    notices: await readMedicalDocumentNotices(tx, {
      createdAt: summary.createdAt,
      sources: summary.sources,
      window: result.reference.window,
    }),
  };
}

/** Document labels and notices for the exact saved summary; At a Glance only. */
export type SummaryDocumentsRead = (
  result: HealthSummaryResult,
) => Promise<OverviewSummaryDocuments | undefined>;

export function applyTo(
  result: HealthSummaryResult,
  documents: OverviewSummaryDocuments | undefined,
): HealthSummaryResult {
  const saved = result.analysis.savedSummary;
  if (!documents || saved?.status !== 'saved') return result;
  return {
    ...result,
    archivedSectionCitations: result.archivedSectionCitations?.map(section =>
      section.map(citation => {
        const title = documents.labels[citation.ordinal];
        return title ? { ...citation, title } : citation;
      }),
    ),
    analysis: {
      ...result.analysis,
      savedSummary: documents.notices.length
        ? { ...saved, documentNotices: documents.notices }
        : saved,
    },
  };
}

/** Reads in its own transaction on the current archive owner only. */
export async function readOn(
  database: SqlDatabase,
  current: (owner: SqlDatabase) => boolean,
  result: HealthSummaryResult,
) {
  if (!current(database)) return;
  let documents: OverviewSummaryDocuments | undefined;
  await database.transaction(async tx => {
    documents = await readOverviewSummaryDocuments(tx, result);
  });
  return current(database) ? documents : undefined;
}
