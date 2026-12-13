import type { SqlDatabase } from '@orot/storage';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { SavedSymptomSummary } from '../diseaseHypotheses/savedSummaries';
import { OMITTED_SUMMARY_CONTENT_NOTE } from '../diseaseHypotheses/summaryPartialValidation';
import { INCOMPLETE_SUMMARY_EVIDENCE_NOTE } from '../diseaseHypotheses/summaryPartialEvidence';
import type { DiseaseHypothesisAnalysis } from '../diseaseHypotheses/types';
import { createSymptomSummaryStorage } from '../storage/symptomSummaryStorage';
import { readStandaloneSavedHealthSummary } from '../storage/standaloneSavedHealthSummary';
import { projectGeneratedSummaryDetail } from './summaryDetail';
import { standaloneSummarySourceLinks } from './standaloneSummarySources';
import type { GeneratedReportRow } from './types';

/** The saved analysis as committed, with its sources offered as saved links. */
function savedAnalysis(saved: SavedSymptomSummary): DiseaseHypothesisAnalysis {
  const { analysis } = saved;
  return {
    presentation: 'symptom_summary',
    ...(analysis.omittedUnsupportedContent === true
      ? { omittedUnsupportedContent: true }
      : {}),
    ...(analysis.incompleteEvidence === true
      ? { incompleteEvidence: true }
      : {}),
    hypotheses: analysis.hypotheses.map(section => ({
      title: section.title,
      summary: section.summary,
      missingData: section.missingData,
      uncertainty: section.uncertainty,
      // Stored references as saved: counted, never restored or re-read.
      supportingEvidence: section.supportingEvidence,
      contraryEvidence: section.contraryEvidence,
    })),
    savedSummary: {
      status: 'saved',
      id: saved.id,
      createdAt: saved.createdAt,
      modelName: saved.modelName,
    },
  };
}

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
  const detail = projectGeneratedSummaryDetail(savedAnalysis(original.saved));
  const warning = [
    detail.warning,
    analysis.omittedUnsupportedContent
      ? OMITTED_SUMMARY_CONTENT_NOTE
      : undefined,
    analysis.incompleteEvidence ? INCOMPLETE_SUMMARY_EVIDENCE_NOTE : undefined,
  ].filter(Boolean);
  return {
    ...detail,
    paragraphs: detail.paragraphs.filter(Boolean),
    ...standaloneSummarySourceLinks(original.saved, original.serialized),
    warning: warning.join('\n\n'),
  };
}
