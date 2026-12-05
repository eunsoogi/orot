import { readableHypothesis } from '../diseaseHypotheses/readableHypothesis';
import type { DiseaseHypothesisAnalysis } from '../diseaseHypotheses/types';
import type { GeneratedReportDetail } from './types';

/** The report and its bookmark display use the same read-only presentation,
 * with no notice about when it was made or whether records changed. */
export function projectGeneratedSummaryDetail(
  analysis: DiseaseHypothesisAnalysis,
): GeneratedReportDetail {
  return {
    analysis,
    paragraphs: analysis.hypotheses
      .map(readableHypothesis)
      .flatMap(h => [h.title, h.summary, h.uncertainty, ...h.missingData]),
  };
}
