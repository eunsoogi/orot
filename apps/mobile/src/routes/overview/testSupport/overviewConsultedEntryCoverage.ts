import { conversationIntentRequests } from '../../../aiFeatures/integration/conversationIntent';
import type { RagConversationRunOptions } from '../../../ragConversation/service';

/** The fresh CTA cannot silently omit a genuine or unknown write action. */
export async function expectOverviewHistoryAction(
  mode: string,
  { actions }: RagConversationRunOptions['workflow'],
) {
  if (mode === 'stock-history-port') expect(actions).toHaveLength(0);
  if (mode !== 'existing-action') return;
  const action = actions?.find(
    value => value.id === 'save-past-health-history',
  );
  const input = { userMessage: conversationIntentRequests.possibilities };
  expect(action).toBeDefined();
  expect(action?.parseInput(input)).toBeUndefined();
  expect(await action?.authorize(input, new AbortController().signal)).toBe(
    false,
  );
}
