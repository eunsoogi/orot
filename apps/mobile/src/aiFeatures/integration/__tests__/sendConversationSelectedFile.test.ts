import {
  createChatGPTPlanProvider,
  type ChatGPTPlanNativeBridge,
} from '@orot/provider-openai';
import { createApiKeyLanguageModelProvider } from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import type { SelectedAiResolution } from '../provider';
import { createConversationSelectedFileSend } from '../sendConversationSelectedFile';

type ReadySelection = Extract<SelectedAiResolution, { status: 'ready' }>;

function claudeSelection(transportText = 'Reviewed document.'): ReadySelection {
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
    transport: async () => ({
      status: 200,
      json: {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'text', text: transportText }],
        stop_reason: 'end_turn',
      },
    }),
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
      availability: 'available',
    },
  } as unknown as ReadySelection;
}

test('sends verified PDF bytes only after explicit file consent', async () => {
  const confirm = jest.fn(async () => true);
  const readVerifiedOriginal = jest.fn(async () => ({
    mediaType: 'application/pdf' as const,
    base64: 'JVBERi0xLjQK',
    byteCount: 9,
  }));
  const run = createConversationSelectedFileSend({
    selected: claudeSelection('Synthetic PDF reply.'),
    fileExtension: 'pdf',
    mediaType: 'application/pdf',
    byteCount: 9,
    prompt: 'Check this lab note.',
    signal: new AbortController().signal,
    isCurrent: () => true,
    readVerifiedOriginal,
    subscribeInvalidation: () => () => {},
    confirm,
  });

  await expect(run()).resolves.toEqual({
    status: 'answer',
    text: 'Synthetic PDF reply.',
  });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(readVerifiedOriginal).toHaveBeenCalledTimes(1);
});

test('refuses unsupported model, unsupported format, denied consent, and unverified bytes without sending', async () => {
  const planProvider = createChatGPTPlanProvider({
    bridge: {} as ChatGPTPlanNativeBridge,
    issuedClientID: 'synthetic',
    model: { slug: 'gpt-6.2-sol', displayName: 'Sol' },
  });
  const unsupportedSelection = {
    status: 'ready',
    provider: planProvider,
    modelId: 'gpt-6.2-sol',
    recipient: 'OpenAI',
    remoteProcessing: true,
    selection: { providerId: planProvider.id, modelId: 'gpt-6.2-sol' },
    option: {
      provider: planProvider,
      modelId: 'gpt-6.2-sol',
      displayName: 'Sol',
      privacyBoundary: 'selected-context-remote',
      availability: 'available',
    },
  } as unknown as ReadySelection;

  const confirm = jest.fn(async () => true);
  const read = jest.fn(async () => null);

  const unsupportedModel = createConversationSelectedFileSend({
    selected: unsupportedSelection,
    fileExtension: 'pdf',
    mediaType: 'application/pdf',
    byteCount: 9,
    prompt: 'Hi',
    signal: new AbortController().signal,
    isCurrent: () => true,
    readVerifiedOriginal: read,
    subscribeInvalidation: () => () => {},
    confirm,
  });
  await expect(unsupportedModel()).resolves.toEqual({
    status: 'unsupported_model',
  });
  expect(confirm).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();

  const unsupportedFormat = createConversationSelectedFileSend({
    selected: claudeSelection(),
    fileExtension: 'docx',
    mediaType: 'application/octet-stream',
    byteCount: 9,
    prompt: 'Hi',
    signal: new AbortController().signal,
    isCurrent: () => true,
    readVerifiedOriginal: read,
    subscribeInvalidation: () => () => {},
    confirm,
  });
  await expect(unsupportedFormat()).resolves.toEqual({
    status: 'unsupported_format',
  });
  expect(confirm).not.toHaveBeenCalled();

  const refused = createConversationSelectedFileSend({
    selected: claudeSelection(),
    fileExtension: 'txt',
    mediaType: 'text/plain',
    byteCount: 5,
    prompt: 'Hi',
    signal: new AbortController().signal,
    isCurrent: () => true,
    readVerifiedOriginal: read,
    subscribeInvalidation: () => () => {},
    confirm: async () => false,
  });
  await expect(refused()).resolves.toEqual({ status: 'refused' });
  expect(read).not.toHaveBeenCalled();

  const mismatchedBytes = createConversationSelectedFileSend({
    selected: claudeSelection(),
    fileExtension: 'txt',
    mediaType: 'text/plain',
    byteCount: 5,
    prompt: 'Hi',
    signal: new AbortController().signal,
    isCurrent: () => true,
    readVerifiedOriginal: async () => ({
      mediaType: 'text/plain',
      base64: 'YWJj',
      byteCount: 3,
      utf8Text: 'abc',
    }),
    subscribeInvalidation: () => () => {},
    confirm: async () => true,
  });
  await expect(mismatchedBytes()).resolves.toEqual({ status: 'unavailable' });

  const missingUtf8Text = createConversationSelectedFileSend({
    selected: claudeSelection(),
    fileExtension: 'txt',
    mediaType: 'text/plain',
    byteCount: 3,
    prompt: 'Hi',
    signal: new AbortController().signal,
    isCurrent: () => true,
    readVerifiedOriginal: async () => ({
      mediaType: 'text/plain',
      base64: 'YWJj',
      byteCount: 3,
    }),
    subscribeInvalidation: () => () => {},
    confirm: async () => true,
  });
  await expect(missingUtf8Text()).resolves.toEqual({ status: 'unavailable' });
});
