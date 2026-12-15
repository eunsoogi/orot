import {
  prepareConversationContext,
  type ConversationContextPorts,
} from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import {
  type PromptSession as Session,
  signal,
} from '../../../storage/testSupport/promptCheckpointSessions';
import { createConversationContextPorts } from '../conversationContextPorts';

/** Synthetic selections and the same four-turn budget for competing requests. */
export const gemini = 'gemini-api:model-a:epoch-1';
export const claude = 'anthropic-api:model-b:epoch-2';
export const summary = (text: string) => ({ status: 'summary' as const, text });
export const ports = (
  target: Session,
  routeKey: string,
  summarize: ConversationContextPorts['summarize'],
  limit = 4,
) =>
  createConversationContextPorts({
    ...target,
    routeKey,
    fits: context => context.turns.length <= limit,
    summarize,
  });
export const run = (target: Session, routeKey: string, text: string) =>
  prepareConversationContext(
    ports(target, routeKey, async () => summary(text)),
    signal,
  );

export async function rows(db: SqlDatabase) {
  return (
    await db.execute(
      'SELECT route_key, covered_count, payload FROM conversation_prompt_checkpoints ORDER BY session_id',
    )
  ).rows;
}
