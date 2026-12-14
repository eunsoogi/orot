import type { DiseaseHypothesisAnalysis } from '../diseaseHypotheses/types';

/** Projects an already admitted archived summary without restoring raw references. */
export function projectArchivedSummaryAnalysis(
  analysis: DiseaseHypothesisAnalysis,
): DiseaseHypothesisAnalysis {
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
      supportingEvidence: [],
      contraryEvidence: [],
    })),
  };
}
