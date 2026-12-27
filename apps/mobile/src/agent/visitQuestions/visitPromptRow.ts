import {
  readableCoverage,
  readableSourceTime,
  readableVisitContext,
} from '../../aiFeatures/integration/readablePromptRows';
import type {
  VisitQuestionEvidenceItem,
  VisitQuestionResponderInput,
} from './taskContract';

/** What a model reads of one source. Ephemeral aliases preserve exact citation
 * matching without exposing local record IDs. */
export const visitPromptRow = (item: VisitQuestionEvidenceItem) => ({
  evidenceId: item.evidenceId,
  sourceKind: item.sourceKind,
  effectiveTime: readableSourceTime(item.effectiveTime),
  reviewState: item.reviewState,
  content: item.content,
});

/** The request, its context and its evidence, one part on each line. */
export const visitPromptLines = ({
  request,
  context,
  evidence,
}: VisitQuestionResponderInput) => [
  `Request: ${request}`,
  `Appointment and user context: ${JSON.stringify(readableVisitContext(context))}`,
  `Available evidence: ${JSON.stringify(evidence.items.map(visitPromptRow))}`,
  `Record conflicts: ${JSON.stringify(evidence.conflicts)}`,
  `Search coverage and limits: ${JSON.stringify(readableCoverage(evidence.coverage))}`,
];
