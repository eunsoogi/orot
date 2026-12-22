import { act, render, screen } from '@testing-library/react-native';
import {
  InMemoryFakeLanguageModelProvider,
  type LanguageModelProvider,
  type ProviderErrorCode,
} from '@orot/model-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { t } from '../../i18n';
import { createConversationSessions } from '../conversationSessions';
import { runRagConversationTurn } from '../service';
import { fixture } from '../testSupport/conversationEnvelopeFixtures';
import { Transcript } from '../testSupport/VerifiedStreamTranscript';

jest.mock('../../layout/AiResponseText', () => ({
  AiResponseText: require('react-native').Text,
}));

const question = 'Synthetic question';
const opening = 'Synthetic first reply';
const partial = 'Synthetic partial answer';
const tooLarge =
  '이 요청은 선택한 모델이 한 번에 처리할 수 있는 범위를 넘었어요.';
const general = '답변을 만들지 못했어요. 잠시 후 다시 시도해 주세요.';
const oneShot = { streaming: false, toolCalling: false } as const;

type Failure = Extract<ProviderErrorCode, 'context_limit' | 'internal_error'>;

type SyntheticModel = {
  readonly provider: LanguageModelProvider;
  readonly sent: jest.SpyInstance;
  readonly remoteProcessing: boolean;
};

/** The real on-device adapter with a synthetic native rejection. */
function onDevice(failure: Failure): SyntheticModel {
  const native = new FakeNativeBridge();
  const sent = jest.spyOn(native, 'generate').mockRejectedValue(
    Object.assign(new Error('Private native detail'), {
      code:
        failure === 'context_limit'
          ? 'CONTEXT_LIMIT_EXCEEDED'
          : 'GENERATION_FAILED',
    }),
  );
  const apple = new AppleFoundationModelsProvider(native);
  const provider: LanguageModelProvider = {
    id: apple.id,
    kind: apple.kind,
    displayName: apple.displayName,
    capabilities: { ...apple.capabilities, ...oneShot },
    generate: apple.generate.bind(apple),
  };
  return { provider, sent, remoteProcessing: false };
}

function cloud(failure: Failure): SyntheticModel {
  const provider = new InMemoryFakeLanguageModelProvider({
    id: 'synthetic-cloud',
    capabilities: { processing: 'remote', ...oneShot },
    error: {
      code: failure,
      message: 'Private provider detail',
      retryable: false,
    },
  });
  return {
    provider,
    sent: jest.spyOn(provider, 'generate'),
    remoteProcessing: true,
  };
}

/** Send one typed question through the real session store, turn and transcript. */
async function failedTurn(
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

const models = [
  ['on-device', onDevice],
  ['cloud', cloud],
] as const;

test.each(models)(
  'a question that is too large for the %s model says so',
  async (_kind, model) => {
    const { store, session, sent } = await failedTurn(model('context_limit'));
    expect(t('ragConversation.possibilityContextLimit')).toBe(tooLarge);
    expect(screen.getAllByText(tooLarge)).toHaveLength(1);
    expect(screen.queryByText(general)).toBeNull();
    // One request, the question back in the composer and no made-up answer.
    expect(sent).toHaveBeenCalledTimes(1);
    expect(session.draft).toBe(question);
    expect(session.messages).toEqual([
      expect.objectContaining({
        role: 'user',
        content: question,
        failed: true,
      }),
    ]);
    store.dispose();
  },
);

test.each(models)(
  'a first reply shown before the %s model ran out of room stays',
  async (_kind, model) => {
    const { store, session, sent, beforeFailure } = await failedTurn(
      model('context_limit'),
      { opening, partial },
    );
    expect(beforeFailure).toMatchObject({
      initialResponse: { callId: 'first', text: opening },
      content: partial,
    });
    expect(screen.getByText(opening)).toBeTruthy();
    expect(screen.getByText(partial)).toBeTruthy();
    expect(screen.getAllByText(tooLarge)).toHaveLength(1);
    expect(screen.queryByText(general)).toBeNull();
    expect(session.messages.at(-1)).toMatchObject({
      role: 'assistant',
      content: partial,
      initialResponse: { callId: 'first', text: opening },
      activity: tooLarge,
      incomplete: true,
    });
    expect(sent).toHaveBeenCalledTimes(1);
    store.dispose();
  },
);

test.each(models)(
  'another failure of the %s model keeps the general error and the first reply',
  async (_kind, model) => {
    const { store } = await failedTurn(model('internal_error'), { opening });
    expect(screen.getByText(opening)).toBeTruthy();
    expect(screen.getAllByText(general)).toHaveLength(1);
    expect(screen.queryByText(tooLarge)).toBeNull();
    store.dispose();
  },
);
