import type { EvidenceItem, TaskResponderContract } from '@orot/agent-runtime';
import { retainApprovedPlainTextIdentity } from '@orot/model-runtime';
import type { LanguageModelMessage } from '@orot/model-runtime';

type MatchEvidence = (id: string, content: string) => boolean;
const issued = new WeakMap<
  LanguageModelMessage,
  { content: string; matches: MatchEvidence }
>();

/** No marker reaches wire JSON. Both exact task message identity and bytes must survive formatting. */
export function readCanonicalHealthPromptWitness(
  message: LanguageModelMessage,
) {
  const witness = issued.get(message);
  return message.role === 'user' && witness?.content === message.content
    ? witness.matches
    : undefined;
}

/** Wrap the final stock task producer, after it has finished transforming the generated prompt. */
export function withCanonicalHealthPromptWitness<T>(
  task: TaskResponderContract<T>,
  owns?: (item: EvidenceItem) => boolean,
): TaskResponderContract<T> {
  if (!owns) return task;
  const split = task.splitConversationTurn;
  return {
    ...task,
    // The ordered layout moves the evidence into a message of its own.
    ...(split
      ? {
          splitConversationTurn(content, original) {
            const parts = split.call(task, content, original);
            const matches =
              original && readCanonicalHealthPromptWitness(original);
            const turnMessage: LanguageModelMessage = {
              role: 'user',
              content: parts.turn,
            };
            if (!matches || !retainApprovedPlainTextIdentity(turnMessage))
              return parts;
            issued.set(turnMessage, { content: parts.turn, matches });
            return { ...parts, turnMessage };
          },
        }
      : {}),
    createMessages(input, phase) {
      const messages = task.createMessages(input, phase);
      const admitted = new Map<string, string>();
      const counts = new Map<string, number>();
      for (const { evidenceId } of input.evidence.items)
        counts.set(evidenceId, (counts.get(evidenceId) ?? 0) + 1);
      for (const item of input.evidence.items) {
        if (
          item.sourceKind === 'personal_record' &&
          counts.get(item.evidenceId) === 1 &&
          owns(item)
        )
          admitted.set(item.evidenceId, item.content);
      }
      if (!admitted.size) return messages;
      const matches: MatchEvidence = (id, content) =>
        admitted.get(id) === content;
      for (const message of messages) {
        if (
          message.role === 'user' &&
          typeof message.content === 'string' &&
          retainApprovedPlainTextIdentity(message)
        )
          issued.set(message, { content: message.content, matches });
      }
      return messages;
    },
  };
}
