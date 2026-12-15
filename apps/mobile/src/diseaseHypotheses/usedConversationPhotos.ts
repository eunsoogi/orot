import type { DiseaseHypothesisAnalysis } from './types';

/** The used-photo lines of a possibility result, when well formed. A summary
 * never carries them, and a malformed saved list is dropped, not shown. */
export function usedConversationPhotos(analysis: DiseaseHypothesisAnalysis) {
  const lines: unknown = analysis.conversationPhotos;
  return analysis.presentation !== 'symptom_summary' &&
    Array.isArray(lines) &&
    lines.length > 0 &&
    lines.length <= 4 &&
    lines.every(line => typeof line === 'string' && line.length <= 80)
    ? (lines as readonly string[])
    : undefined;
}
