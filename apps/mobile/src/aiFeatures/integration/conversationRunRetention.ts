import { createConversationRetentionBridge } from './conversationRetentionBridge';
import {
  conversationRetentionHistoryOptions,
  type FreshConversationHistory,
} from './freshConversationDialogue';
type Bridge = Parameters<typeof createConversationRetentionBridge>[0];
export function createConversationRunRetention(
  input: Pick<Bridge, 'observer' | 'registry' | 'signal'> & {
    request: string;
    photo?: { submitted: NonNullable<Bridge['submittedInput']> };
    selected: { provider: { id: string }; modelId: string };
    entry?: Bridge['entryContext'];
    history: FreshConversationHistory;
    currentHistory: () => FreshConversationHistory;
  },
) {
  const {
    observer,
    registry,
    request,
    photo,
    selected,
    entry,
    history,
    currentHistory,
    signal,
  } = input;
  return createConversationRetentionBridge({
    observer,
    registry,
    question: request,
    ...(photo ? { submittedInput: photo.submitted } : {}),
    providerId: selected.provider.id,
    modelId: selected.modelId,
    entryContext: entry,
    ...conversationRetentionHistoryOptions(history),
    currentHistory: () => conversationRetentionHistoryOptions(currentHistory()),
    signal,
  });
}
