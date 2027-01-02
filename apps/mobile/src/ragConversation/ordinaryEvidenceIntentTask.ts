import type {
  ConversationEvidenceIntent,
  TaskResponderContract,
} from '@orot/agent-runtime';
import type { GroundedRagAnswer } from './task';
import { conversationEvidenceIntentVersion } from './scopedConversationVersion';
import { restoreScopedConversationTask } from './scopedConversationTask';

type Task = TaskResponderContract<GroundedRagAnswer>;
const guidance = {
  'record-aggregate':
    'Current question asks for a personal-record aggregate or comparison. Prefer local-health-context for the requested period and topics, not unrelated transcripts or saved outputs.',
  'record-detail':
    'Current question asks for individual personal entries. Use the matching health or record tool for the requested facts, not unrelated transcripts or saved outputs.',
  'general-knowledge':
    'Current question asks for general information, not personal records. Answer directly without unrelated record or transcript reads; respect explicit exclusions and existing medical evidence rules.',
  social:
    'Current turn is social dialogue, not a record question. Reply naturally without an evidence search.',
} as const;

/** The owner-checked prelude is a semantic hint only. Tools, schemas, evidence,
 * consent and the terminal validator retain their existing authority. */
export function withOrdinaryEvidenceIntent(
  task: Task,
  kind?: ConversationEvidenceIntent,
): Task {
  if (!kind || kind === 'uncertain') return task;
  const taskVersion = `${task.taskVersion}:evidence-${kind}`;
  if (!conversationEvidenceIntentVersion(taskVersion)) return task;
  return {
    ...task,
    taskVersion,
    systemPrompt: `${task.systemPrompt} ${guidance[kind]}`,
  };
}

/** Restore the frozen base, then the exact semantic instruction of this send. */
export function restoreEvidenceScopedConversationTask(version: string) {
  const hint = conversationEvidenceIntentVersion(version);
  if (!hint) return restoreScopedConversationTask(version);
  const base = restoreScopedConversationTask(hint.base);
  return base && withOrdinaryEvidenceIntent(base, hint.kind);
}
