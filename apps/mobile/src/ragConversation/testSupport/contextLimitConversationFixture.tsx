import { act, render } from '@testing-library/react-native';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { createConversationSessions } from '../conversationSessions';
import { runRagConversationTurn } from '../service';
import { fixture } from './conversationEnvelopeFixtures';
import { Transcript } from './VerifiedStreamTranscript';

export const question = 'Synthetic question';
export const opening = 'Synthetic first reply';
export const partial = 'Synthetic partial answer';
export const tooLarge =
  '이 요청은 선택한 모델이 한 번에 처리할 수 있는 범위를 넘었어요.';
export const general = '답변을 만들지 못했어요. 잠시 후 다시 시도해 주세요.';
export const oneShot = { streaming: false, toolCalling: false } as const;

export type SyntheticModel = {
  readonly provider: LanguageModelProvider;
  readonly sent: jest.SpyInstance;
  readonly remoteProcessing: boolean;
};

/** Send one typed question through the real session store, turn and transcript. */
export async function failedTurn(
  { provider, sent, remoteProcessing }: SyntheticModel,
  shown: { opening?: string; partial?: string } = {},
) {
  const store = createConversationSessions();
  await render(<Transcript store={store} />);
  const id = store.getSnapshot().activeId;
  const { options } = fixture();
  const { workflow } = options;
  let beforeFailure: unknown;
  await act(async () => {
    store.setDraft(id, question);
    await store.send(id, async (text, previousMessages, signal, observer) => {
      if (shown.opening)
        await observer!.onReviewedOpening!(
          { callId: 'first', text: shown.opening },
          signal!,
        );
      if (shown.partial)
        observer!.onTaskStreamEvent!({
          type: 'text_snapshot',
          text: shown.partial,
        });
      beforeFailure = store.getSnapshot().sessions[0]!.pendingMessage;
      return runRagConversationTurn({
        ...options,
        question: text,
        previousMessages,
        workflow: {
          ...workflow,
          provider,
          execution: {
            ...workflow.execution,
            providerId: provider.id,
            remoteProcessing,
          },
        },
      });
    });
  });
  return {
    store,
    session: store.getSnapshot().sessions[0]!,
    sent,
    beforeFailure,
  };
}
