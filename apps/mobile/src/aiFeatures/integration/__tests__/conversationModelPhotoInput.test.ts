import {
  chatGPTPlanDirectPhoto,
  createChatGPTPlanProvider,
  type ChatGPTPlanNativeBridge,
  type ChatGPTPlanNativeEvent,
} from '@orot/provider-openai';
import {
  conversationModelPhotoInput,
  conversationPhotoFailure,
} from '../conversationModelPhotoInput';
import type { SelectedAiResolution } from '../provider';
import { syntheticDirectJPEG } from '../testSupport/directPhotoSendFixture';

type DirectPhotoSender = NonNullable<ReturnType<typeof chatGPTPlanDirectPhoto>>;
// The real sender, with `send` observable (the sender object itself is frozen).
jest.mock('@orot/provider-openai', () => {
  const actual = jest.requireActual<typeof import('@orot/provider-openai')>(
    '@orot/provider-openai',
  );
  const observed = new WeakMap<object, DirectPhotoSender>();
  return {
    ...actual,
    chatGPTPlanDirectPhoto(
      provider: Parameters<typeof actual.chatGPTPlanDirectPhoto>[0],
    ) {
      const sender = actual.chatGPTPlanDirectPhoto(provider);
      if (!sender) return sender;
      if (!observed.has(sender))
        observed.set(sender, {
          ...sender,
          send: jest.fn((...args: Parameters<DirectPhotoSender['send']>) =>
            sender.send(...args),
          ),
        });
      return observed.get(sender);
    },
  };
});

/** Synthetic accounts, models and replies only; no native bridge or real AI is used. */
function selection(
  options: {
    slug?: string;
    supportsDirectPhoto?: boolean;
    reply?: (id: string, emit: (event: ChatGPTPlanNativeEvent) => void) => void;
  } = {},
) {
  const slug = options.slug ?? 'gpt-6.2-sol';
  let listener: ((event: ChatGPTPlanNativeEvent) => void) | undefined;
  const startPhotoResponse = jest.fn(async (id: string) => {
    options.reply?.(id, event => listener?.(event));
  });
  const bridge: ChatGPTPlanNativeBridge = {
    startResponse: jest.fn(async () => {}),
    startPhotoResponse,
    cancelResponse: jest.fn(),
    listModels: async () => [],
    subscribe(handler) {
      listener = handler;
      return () => {
        listener = undefined;
      };
    },
  };
  const provider = createChatGPTPlanProvider({
    bridge,
    issuedClientID: 'synthetic-account',
    model: {
      slug,
      displayName: 'Synthetic model',
      supportsDirectPhoto: options.supportsDirectPhoto ?? true,
    },
    requestIDFactory: () => 'synthetic-request',
  });
  const selected: SelectedAiResolution = {
    status: 'ready',
    provider,
    modelId: slug,
    recipient: 'Synthetic recipient',
    remoteProcessing: true,
    option: {
      provider,
      modelId: slug,
      displayName: 'Synthetic model',
      privacyBoundary: 'selected-context-remote',
      availability: { status: 'available' },
    },
    selection: { providerId: provider.id, modelId: slug },
  };
  return { selected, startPhotoResponse };
}

const call = (signal = new AbortController().signal) => ({
  jpegBase64s: [syntheticDirectJPEG],
  prompt: 'synthetic instruction',
  signal,
  isCurrent: () => true,
});

test('answers one question: can the selected conversation model receive photos', () => {
  expect(conversationModelPhotoInput({ status: 'selection-required' })).toEqual(
    {
      status: 'unselected',
    },
  );
  expect(conversationModelPhotoInput({ status: 'unavailable' })).toEqual({
    status: 'unavailable',
  });
  expect(
    conversationModelPhotoInput(
      selection({ supportsDirectPhoto: false }).selected,
    ),
  ).toEqual({
    status: 'unsupported',
  });
  expect(
    conversationModelPhotoInput(
      selection({ slug: 'synthetic-text-model' }).selected,
    ),
  ).toEqual({
    status: 'unsupported',
  });
  const { selected } = selection();
  if (selected.status !== 'ready') throw new Error('unreachable');
  expect(
    conversationModelPhotoInput({ ...selected, remoteProcessing: false })
      .status,
  ).toBe('unsupported');
  expect(conversationModelPhotoInput(selected)).toMatchObject({
    status: 'supported',
    providerId: 'chatgpt-plan:synthetic-account:gpt-6.2-sol',
    modelId: 'gpt-6.2-sol',
    recipient: 'Synthetic recipient',
    modelName: 'Synthetic model',
  });
});

test('sends the given photos and instruction through the photo port and returns the text', async () => {
  const { selected, startPhotoResponse } = selection({
    reply: (requestId, emit) => {
      emit({ requestId, type: 'response_started', responseId: 'r' });
      emit({ requestId, type: 'completed', text: '김치찌개' });
    },
  });
  const input = conversationModelPhotoInput(selected);
  if (input.status !== 'supported') throw new Error('unsupported');
  await expect(input.send(call())).resolves.toEqual({
    status: 'text',
    text: '김치찌개',
  });
  expect(startPhotoResponse).toHaveBeenCalledWith(
    'synthetic-request',
    'synthetic-account',
    {
      model: 'gpt-6.2-sol',
      directPhoto: {
        text: 'synthetic instruction',
        jpegBase64: syntheticDirectJPEG,
      },
    },
  );
});

test.each([
  [{ kind: 'authentication' }, 'auth'],
  [{ kind: 'usage_limit' }, 'quota'],
  [{ kind: 'offline' }, 'offline'],
  [{ code: 'safety_refusal' }, 'refused'],
  [{ kind: 'transport' }, 'unavailable'],
] as const)('a native failure %j is reported as %s', async (error, reason) => {
  const { selected } = selection({
    reply: (requestId, emit) => emit({ requestId, type: 'failed', error }),
  });
  const input = conversationModelPhotoInput(selected);
  if (input.status !== 'supported') throw new Error('unsupported');
  await expect(input.send(call())).resolves.toEqual({
    status: 'failed',
    reason,
  });
});

test('an aborted or replaced owner is cancelled before anything starts', async () => {
  const { selected, startPhotoResponse } = selection();
  const input = conversationModelPhotoInput(selected);
  if (input.status !== 'supported') throw new Error('unsupported');
  const controller = new AbortController();
  controller.abort();
  await expect(input.send(call(controller.signal))).resolves.toEqual({
    status: 'cancelled',
  });
  await expect(
    input.send({ ...call(), isCurrent: () => false }),
  ).resolves.toEqual({
    status: 'cancelled',
  });
  await expect(
    input.send({ ...call(), jpegBase64s: ['not-a-jpeg'] }),
  ).resolves.toEqual({
    status: 'failed',
    reason: 'unavailable',
  });
  // An instruction over 4000 characters never reaches the provider's sender.
  const sender = chatGPTPlanDirectPhoto(selected.provider)!;
  const send = jest.mocked(sender.send);
  await expect(
    input.send({ ...call(), prompt: 'a'.repeat(4001) }),
  ).resolves.toEqual({
    status: 'failed',
    reason: 'unavailable',
  });
  expect(send).not.toHaveBeenCalled();
  expect(startPhotoResponse).not.toHaveBeenCalled();
});

test('unknown failures stay generic', () => {
  expect(conversationPhotoFailure(undefined)).toBe('unavailable');
  expect(
    conversationPhotoFailure({
      code: 'credential_unavailable',
      message: '',
      retryable: false,
    }),
  ).toBe('auth');
});
