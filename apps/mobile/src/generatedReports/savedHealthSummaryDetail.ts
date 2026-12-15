import type { SqlDatabase } from '@orot/storage';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import { projectSavedSymptomSummaryAnalysis } from '../diseaseHypotheses/savedSummaries';
import { OMITTED_SUMMARY_CONTENT_NOTE } from '../diseaseHypotheses/summaryPartialValidation';
import { createSymptomSummaryStorage } from '../storage/symptomSummaryStorage';
import { readStandaloneSavedHealthSummary } from '../storage/standaloneSavedHealthSummary';
import { projectGeneratedSummaryDetail } from './summaryDetail';
import { standaloneSummarySourceLinks } from './standaloneSummarySources';
import type { GeneratedReportRow } from './types';

/** A saved report is shown exactly as it was saved: its sources were checked
 * then, and deletions remove it on write. No source is read or rechecked
 * here, and no "changed" or "historical" notice is attached; the general
 * non-diagnostic caption stays. */
export async function readSavedHealthSummaryDetail(
  database: SqlDatabase,
  row: GeneratedReportRow,
  signal: AbortSignal,
  _data?: () => Promise<AiFeatureLocalData>,
  confirmHistorical?: () => Promise<boolean>,
  retentionGuardsPrepared = false,
  selected?: () => boolean,
) {
  const current = () => !signal.aborted && selected?.() !== false;
  if (row.key !== `summary:${row.id}` || !current()) return null;
  if (!retentionGuardsPrepared)
    await createSymptomSummaryStorage(database).prepareRetentionGuards();
  const original = await readStandaloneSavedHealthSummary(
    database,
    row,
    signal,
    current,
  );
  if (!original || !current()) return null;
  // Only a retained display passes its owner check (an access witness).
  const confirm = confirmHistorical ?? (async () => !signal.aborted);
  if (original.sourceRevision && !(await confirm())) return null;
  if (signal.aborted) return null;
  const { analysis } = original.saved;
  const detail = projectGeneratedSummaryDetail(
    projectSavedSymptomSummaryAnalysis(original.saved, {
      includeEvidence: true,
    }),
  );
  const warning = [
    detail.warning,
    analysis.omittedUnsupportedContent
      ? OMITTED_SUMMARY_CONTENT_NOTE
      : undefined,
  ].filter(Boolean);
  return {
    ...detail,
    paragraphs: detail.paragraphs.filter(Boolean),
    ...standaloneSummarySourceLinks(original.saved, original.serialized),
    warning: warning.join('\n\n'),
  };
}
