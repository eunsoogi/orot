import {
  historicalRecordFirstResponsePrompt,
  recordFirstResponsePrompt,
} from '../agent/execution/recordFirstResponsePrompt';
import {
  historicalObservedRecordAnswerPolicy,
  observedRecordAnswerPolicy,
} from '../agent/execution/observedRecordAnswerPolicy';
import { withVersionedConversationPrompt } from './possibilityClinicalRelevance';
import {
  possibilityCompletionTaskVersion,
  withPossibilityCompletion,
} from './possibilityCompletionTask';
import { ragConversationTask as historicalTask } from './task';
import { splitConversationTurn } from './conversationRequestHistory';

/** Fresh sends use the current copy; replays keep the exact prompt of their saved version. */
export const freshConversationTask = withVersionedConversationPrompt(
  historicalTask,
  historicalTask.systemPrompt
    .replace(historicalRecordFirstResponsePrompt, recordFirstResponsePrompt)
    .replace(historicalObservedRecordAnswerPolicy, observedRecordAnswerPolicy),
  '75',
);

/** The text stays identical to v75. New request ordering has its own replay identity. */
export const orderedConversationTask = withVersionedConversationPrompt(
  freshConversationTask,
  freshConversationTask.systemPrompt,
  '75-prefix',
  { splitConversationTurn },
);

/** Alias admission is limited to fresh app-routed Disease Possibility reports. */
export const freshPossibilityEvidenceProseTask =
  withVersionedConversationPrompt(
    freshConversationTask,
    freshConversationTask.systemPrompt,
    '77',
  );

/** Preserve supported measurements alongside uncited administrative metadata on fresh reports. */
export const freshPossibilityMeasuredEvidenceTask =
  withVersionedConversationPrompt(
    freshPossibilityEvidenceProseTask,
    freshPossibilityEvidenceProseTask.systemPrompt,
    '78',
  );

/** Expose optional completion: complete | partial on fresh possibility reports
 * for every model without altering saved v78 checkpoints. */
export const freshPossibilityCompletionTask = withVersionedConversationPrompt(
  freshPossibilityMeasuredEvidenceTask,
  freshPossibilityMeasuredEvidenceTask.systemPrompt,
  possibilityCompletionTaskVersion,
  undefined,
  withPossibilityCompletion,
);
