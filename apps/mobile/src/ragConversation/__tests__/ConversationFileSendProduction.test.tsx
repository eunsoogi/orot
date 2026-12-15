import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createApiKeyLanguageModelProvider } from '../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import { AttachmentChooserEnabled } from '../ConversationAttachmentChooser';
import { ConversationRecordingComposer } from '../ConversationRecordingComposer';
import * as fileNative from '../conversationFileNativeModule';
import { conversationSelectedFilePorts } from '../conversationSelectedFileAuthorization';
import { createConversationSessions } from '../conversationSessions';

jest.mock('../conversationFileNativeModule', () => ({
  hasConversationFilePicker: jest.fn(() => true),
  pickConversationFile: jest.fn(),
  removeConversationFile: jest.fn(async () => {}),
  invalidateConversationFileDraft: jest.fn(async () => {}),
  consumeVerifiedConversationFile: jest.fn(async () => null),
  conversationFileErrorCode: jest.fn(() => 'UNAVAILABLE'),
}));

jest.mock('../conversationSelectedFileAuthorization', () => ({
  conversationSelectedFilePorts: {
    authorization: jest.fn(),
    grant: jest.fn(),
    confirm: jest.fn(),
  },
}));

type ReadySelection = Extract<SelectedAiResolution, { status: 'ready' }>;

function claudeSelection(onBody?: (body: string) => void): ReadySelection {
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
    transport: async req => {
      onBody?.(req.body ?? '');
      return {
        status: 200,
        json: {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'text', text: 'Verified TXT answer.' }],
          stop_reason: 'end_turn',
        },
      };
    },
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
  } as unknown as ReadySelection;
}

function renderComposer(
  store: ReturnType<typeof createConversationSessions>,
  modelRevision = 1,
) {
  const id = store.getSnapshot().activeId;
  const session = store.getSnapshot().sessions.find(item => item.id === id)!;
  return (
    <AttachmentChooserEnabled.Provider value>
      <ConversationRecordingComposer
        unified
        ordinaryEntry
        modelRevision={modelRevision}
        routeKey="overview"
        session={session}
        store={store}
        send={jest.fn(async () => ({ status: 'unavailable' as const }))}
        onChangeText={value => store.setDraft(id, value)}
        compact={false}
        preflightError=""
        photo={{ status: 'empty', onSelect: jest.fn(), onRemove: jest.fn() }}
      />
    </AttachmentChooserEnabled.Provider>
  );
}

async function stageTxtFile() {
  await fireEvent.press(screen.getByRole('button', { name: '첨부 항목 선택' }));
  const sheet = await screen.findByTestId('conversation-attachment-sheet');
  await fireEvent.press(screen.getByRole('button', { name: /^파일/ }));
  await act(async () => {
    await sheet.props.onDismiss();
  });
  await screen.findByTestId('conversation-file-selection');
}

test('requires Settings selected-file consent, confirms per send, consumes utf8Text once, and commits answer', async () => {
  jest.clearAllMocks();
  let capturedBody = '';
  const selected = claudeSelection(body => {
    capturedBody = body;
  });
  jest.mocked(fileNative.pickConversationFile).mockResolvedValueOnce({
    id: 'receipt-txt',
    mediaType: 'text/plain',
    byteCount: 11,
  });
  jest.mocked(conversationSelectedFilePorts.authorization).mockResolvedValue({
    selected,
    current: () => true,
    subscribe: () => () => {},
  });
  jest.mocked(conversationSelectedFilePorts.grant).mockResolvedValueOnce(null);

  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  store.setDraft(id, 'Summarize this note.');
  const view = await render(renderComposer(store, 1));

  try {
    await stageTxtFile();

    // 1. Missing durable Settings consent blocks send without consuming native file.
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    expect(
      await screen.findByText(
        '설정에서 선택한 파일 전송에 동의해야 파일을 보낼 수 있어요. 설정에서 허용하거나 첨부 파일을 제거해 주세요.',
      ),
    ).toBeTruthy();
    expect(fileNative.consumeVerifiedConversationFile).not.toHaveBeenCalled();
    expect(conversationSelectedFilePorts.confirm).not.toHaveBeenCalled();

    // 2. Grant active, user cancels per-send confirmation -> file stays staged, not consumed.
    jest.mocked(conversationSelectedFilePorts.grant).mockResolvedValue({
      current: () => true,
      subscribe: () => () => {},
    });
    jest
      .mocked(conversationSelectedFilePorts.confirm)
      .mockResolvedValueOnce(false);
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    expect(conversationSelectedFilePorts.confirm).toHaveBeenCalledTimes(1);
    expect(fileNative.consumeVerifiedConversationFile).not.toHaveBeenCalled();
    expect(screen.getByTestId('conversation-file-selection')).toBeTruthy();
    expect(
      store.getSnapshot().sessions.find(item => item.id === id)?.draft,
    ).toBe('Summarize this note.');

    // A refusal must not overwrite a newer question owned by the same editor.
    jest
      .mocked(conversationSelectedFilePorts.confirm)
      .mockImplementationOnce(async () => {
        store.setDraft(id, 'Newer question');
        return false;
      });
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    expect(
      store.getSnapshot().sessions.find(item => item.id === id)?.draft,
    ).toBe('Newer question');
    expect(fileNative.consumeVerifiedConversationFile).not.toHaveBeenCalled();

    // 3. User approves -> consumes verified UTF-8 text and sends non-empty Anthropic document.
    jest
      .mocked(conversationSelectedFilePorts.confirm)
      .mockResolvedValueOnce(true);
    jest
      .mocked(fileNative.consumeVerifiedConversationFile)
      .mockResolvedValueOnce({
        mediaType: 'text/plain',
        base64: 'SGVsbG8gd29ybGQ=',
        byteCount: 11,
        utf8Text: 'Hello world',
      });
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    await act(async () => {});

    expect(fileNative.consumeVerifiedConversationFile).toHaveBeenCalledTimes(1);
    expect(JSON.parse(capturedBody).messages[0].content[1].text).toBe(
      'Newer question',
    );
    expect(JSON.parse(capturedBody).messages[0].content[0]).toEqual({
      type: 'document',
      source: {
        type: 'text',
        media_type: 'text/plain',
        data: 'Hello world',
      },
    });
    expect(screen.queryByTestId('conversation-file-selection')).toBeNull();
    await waitFor(() => {
      const messages =
        store.getSnapshot().sessions.find(item => item.id === id)?.messages ??
        [];
      expect(messages.some(m => m.content === 'Verified TXT answer.')).toBe(
        true,
      );
    });
  } finally {
    view.unmount();
    store.dispose();
  }
});

test('invalidates staged file draft when modelRevision changes', async () => {
  jest.clearAllMocks();
  jest.mocked(fileNative.pickConversationFile).mockResolvedValueOnce({
    id: 'receipt-2',
    mediaType: 'application/pdf',
    byteCount: 512,
  });
  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  const view = await render(renderComposer(store, 1));

  try {
    await stageTxtFile();
    await view.rerender(renderComposer(store, 2));
    expect(fileNative.invalidateConversationFileDraft).toHaveBeenCalledWith(
      `conversation-file:${id}:overview:1`,
    );
    expect(screen.queryByTestId('conversation-file-selection')).toBeNull();
  } finally {
    view.unmount();
    store.dispose();
  }
});
