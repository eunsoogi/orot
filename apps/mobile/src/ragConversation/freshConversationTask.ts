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
