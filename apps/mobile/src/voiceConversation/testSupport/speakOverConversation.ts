import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { RagConversationOutcome } from '../../ragConversation/outcome';
import {
  conversationVoiceDependencies,
  type ConversationVoiceProps,
  type VoiceSelection,
} from '../conversationVoiceDependencies';

/** The app's own voice turn over the displayed conversation; only the
 * speech and the durable request around the sender are synthetic. */
export async function speakOverConversation(input: {
  readonly store: ConversationSessions;
  readonly words: string;
  readonly model: { readonly providerId: string; readonly modelId: string };
  readonly observer: RagConversationObserver;
  readonly signal: AbortSignal;
  readonly onSend: ConversationVoiceProps['onSend'];
}) {
  const { store, model, observer, signal } = input;
  let outcome: RagConversationOutcome | undefined;
  const owned: Partial<ConversationSessions> = {
    ...store,
    setEntryPrompt: () => {},
    sendOwnedPrompt: (_id, prompt, sender) => {
      expect(prompt).toEqual({ spokenQuestion: input.words });
      return {
        cancel: () => true,
        completion: sender(input.words, [], signal, observer).then(result => {
          outcome = result;
          return result.status === 'answer'
            ? { status: 'save_reply', answer: result.answer }
            : { status: 'failure', kind: 'unavailable' };
        }),
      } as ReturnType<ConversationSessions['sendOwnedPrompt']>;
    },
  };
  const { providerId, modelId } = model;
  const answer = await conversationVoiceDependencies({
    native: {} as never,
    latest: {
      current: {
        store: owned,
        sessionId: 1,
        selectionRevision: 0,
        onSend: input.onSend,
      } as unknown as ConversationVoiceProps,
    },
    selected: {
      current: {
        sessionId: 1,
        revision: 0,
        value: { provider: { id: providerId }, modelId } as VoiceSelection,
      },
    },
    owned: { current: null },
  })
    .submit({ sessionId: 1, providerId, turnId: 'turn' }, input.words, signal)
    .catch(() => undefined);
  return { outcome, answer };
}
