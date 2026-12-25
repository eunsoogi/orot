import { readableSourceTime } from '../../aiFeatures/integration/readablePromptRows';
import type { VisitQuestionEvidenceItem } from './taskContract';

/** What a model reads of one source. Ephemeral aliases preserve exact citation
 * matching without exposing local record IDs. */
export const visitPromptRow = (item: VisitQuestionEvidenceItem) => ({
  evidenceId: item.evidenceId,
  sourceKind: item.sourceKind,
  effectiveTime: readableSourceTime(item.effectiveTime),
  reviewState: item.reviewState,
  content: item.content,
});
