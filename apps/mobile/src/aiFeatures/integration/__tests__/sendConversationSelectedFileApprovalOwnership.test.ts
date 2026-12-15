import { createApiKeyLanguageModelProvider } from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import type { SelectedAiResolution } from '../provider';
import { createConversationSelectedFileSend } from '../sendConversationSelectedFile';

type ReadySelection = Extract<SelectedAiResolution, { status: 'ready' }>;
type Mutable = {
  -readonly [K in keyof ReadySelection]: ReadySelection[K];
};

function syntheticClaude(transport: jest.Mock) {
  const descriptor = apiKeyProviderDescriptor('anthropic-api')!;
  const provider = createApiKeyLanguageModelProvider({
    descriptor,
    modelId: 'claude-sonnet-4-6',
    catalogModel: {
      id: 'claude-sonnet-4-6',
      displayName: 'Claude Sonnet',
      directPhoto: true,
    },
    modelDisplayName: 'Claude Sonnet',
    requestKey: async () => 'sk-ant-synthetic',
    transport,
  });
  return {
    status: 'ready',
    provider,
    modelId: 'claude-sonnet-4-6',
    recipient: descriptor.recipient,
    remoteProcessing: true,
    selection: { providerId: provider.id, modelId: 'claude-sonnet-4-6' },
    option: {
      provider,
      modelId: 'claude-sonnet-4-6',
      displayName: 'Claude Sonnet',
      privacyBoundary: 'selected-context-remote',
      availability: { status: 'available' },
    },
  } as unknown as Mutable;
}

const changes = {
  recipient: (selected: Mutable) => {
    selected.recipient = 'Another recipient';
  },
  selection: (selected: Mutable) => {
    selected.selection = { ...selected.selection, providerId: 'other' };
  },
  model: (selected: Mutable) => {
    selected.modelId = 'claude-opus-4-1';
  },
  availability: (selected: Mutable) => {
    selected.option = {
      ...selected.option,
      availability: { status: 'unavailable', message: 'Synthetic outage.' },
    } as Mutable['option'];
  },
} as const;

function harness(change?: (selected: Mutable) => void, during = 'confirm') {
  const transport = jest.fn(async () => ({
    status: 200,
    json: {
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'Synthetic PDF reply.' }],
      stop_reason: 'end_turn',
    },
  }));
  const selected = syntheticClaude(transport);
  const readVerifiedOriginal = jest.fn(async () => {
    if (during === 'read') change?.(selected);
    return {
      mediaType: 'application/pdf' as const,
      base64: 'JVBERi0xLjQK',
      byteCount: 9,
    };
  });
  const confirm = jest.fn(async () => {
    if (during === 'confirm') change?.(selected);
    return true;
  });
  const run = createConversationSelectedFileSend({
    selected: selected as ReadySelection,
    fileExtension: 'pdf',
    mediaType: 'application/pdf',
    byteCount: 9,
    prompt: 'Check this synthetic note.',
    signal: new AbortController().signal,
    isCurrent: () => true,
    readVerifiedOriginal,
    subscribeInvalidation: () => () => {},
    confirm,
  });
  return { run, transport, readVerifiedOriginal, confirm };
}

test('an unchanged route still sends the approved file once', async () => {
  const { run, transport, readVerifiedOriginal, confirm } = harness();
  await expect(run()).resolves.toEqual({
    status: 'answer',
    text: 'Synthetic PDF reply.',
  });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(readVerifiedOriginal).toHaveBeenCalledTimes(1);
  expect(transport).toHaveBeenCalledTimes(1);
});

test.each(Object.keys(changes) as (keyof typeof changes)[])(
  'changing %s during approval refuses before reading or sending',
  async key => {
    const { run, transport, readVerifiedOriginal, confirm } = harness(
      changes[key],
    );
    await expect(run()).resolves.toEqual({ status: 'unsupported_model' });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(readVerifiedOriginal).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  },
);

test.each(Object.keys(changes) as (keyof typeof changes)[])(
  'changing %s while the original is read stops before any request',
  async key => {
    const { run, transport, readVerifiedOriginal } = harness(
      changes[key],
      'read',
    );
    await expect(run()).resolves.toEqual({ status: 'unavailable' });
    expect(readVerifiedOriginal).toHaveBeenCalledTimes(1);
    expect(transport).not.toHaveBeenCalled();
  },
);
