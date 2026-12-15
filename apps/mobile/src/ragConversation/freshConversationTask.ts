import {
  historicalRecordFirstResponsePrompt,
  recordFirstResponsePrompt,
} from '../agent/execution/recordFirstResponsePrompt';
import {
  historicalObservedRecordAnswerPolicy,
  observedRecordAnswerPolicy,
} from '../agent/execution/observedRecordAnswerPolicy';
import { withVersionedConversationPrompt } from './possibilityClinicalRelevance';
import { ragConversationTask as historicalTask } from './task';

/** Fresh sends use the current copy; replays keep the exact prompt of their saved version. */
export const freshConversationTask = withVersionedConversationPrompt(
  historicalTask,
  historicalTask.systemPrompt
    .replace(historicalRecordFirstResponsePrompt, recordFirstResponsePrompt)
    .replace(historicalObservedRecordAnswerPolicy, observedRecordAnswerPolicy),
  '75',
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
