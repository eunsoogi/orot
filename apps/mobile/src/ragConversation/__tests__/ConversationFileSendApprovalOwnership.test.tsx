import { act, fireEvent, render, screen } from '@testing-library/react-native';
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
const DRAFT = 'Summarize this synthetic note.';
const UNSUPPORTED =
  '현재 선택한 모델은 파일 첨부를 지원하지 않아요. 파일을 지원하는 모델을 선택하거나 첨부 파일을 제거해 주세요.';

function syntheticSelection(transport: jest.Mock) {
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
  } as unknown as { -readonly [K in keyof ReadySelection]: ReadySelection[K] };
}

async function setup(onConfirm: (selected: ReadySelection) => void) {
  jest.clearAllMocks();
  const transport = jest.fn();
  const selected = syntheticSelection(transport);
  jest.mocked(fileNative.pickConversationFile).mockResolvedValueOnce({
    id: 'synthetic-receipt',
    mediaType: 'text/plain',
    byteCount: 11,
  });
  jest.mocked(conversationSelectedFilePorts.authorization).mockResolvedValue({
    selected: selected as ReadySelection,
    current: () => true,
    subscribe: () => () => {},
  });
  jest.mocked(conversationSelectedFilePorts.grant).mockResolvedValue({
    current: () => true,
    subscribe: () => () => {},
  });
  jest
    .mocked(conversationSelectedFilePorts.confirm)
    .mockImplementationOnce(async () => {
      onConfirm(selected as ReadySelection);
      return true;
    });
  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  store.setDraft(id, DRAFT);
  const session = store.getSnapshot().sessions.find(item => item.id === id)!;
  const view = await render(
    <AttachmentChooserEnabled.Provider value>
      <ConversationRecordingComposer
        unified
        ordinaryEntry
        modelRevision={1}
        routeKey="overview"
        session={session}
        store={store}
        send={jest.fn(async () => ({ status: 'unavailable' as const }))}
        onChangeText={value => store.setDraft(id, value)}
        compact={false}
        preflightError=""
        photo={{ status: 'empty', onSelect: jest.fn(), onRemove: jest.fn() }}
      />
    </AttachmentChooserEnabled.Provider>,
  );
  await fireEvent.press(screen.getByRole('button', { name: '첨부 항목 선택' }));
  const sheet = await screen.findByTestId('conversation-attachment-sheet');
  await fireEvent.press(screen.getByRole('button', { name: /^파일/ }));
  await act(async () => {
    await sheet.props.onDismiss();
  });
  await screen.findByTestId('conversation-file-selection');
  const draft = () =>
    store.getSnapshot().sessions.find(item => item.id === id)?.draft;
  const dispose = () => {
    view.unmount();
    store.dispose();
  };
  return { transport, draft, dispose };
}

test('a model change during confirmation keeps the draft and shows the refusal', async () => {
  const { transport, draft, dispose } = await setup(selected => {
    (selected as { modelId: string }).modelId = 'claude-opus-4-1';
  });
  try {
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    await act(async () => {});
    expect(conversationSelectedFilePorts.confirm).toHaveBeenCalledTimes(1);
    expect(fileNative.consumeVerifiedConversationFile).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    expect(await screen.findByText(UNSUPPORTED)).toBeTruthy();
    expect(screen.getByTestId('conversation-file-selection')).toBeTruthy();
    expect(draft()).toBe(DRAFT);
  } finally {
    dispose();
  }
});

test('removing the selected file during confirmation reads and sends nothing', async () => {
  const { transport, draft, dispose } = await setup(() => {
    fireEvent.press(screen.getByTestId('conversation-file-remove'));
  });
  try {
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    await act(async () => {});
    expect(conversationSelectedFilePorts.confirm).toHaveBeenCalledTimes(1);
    expect(fileNative.consumeVerifiedConversationFile).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    expect(screen.queryByTestId('conversation-file-selection')).toBeNull();
    expect(draft()).toBe(DRAFT);
  } finally {
    dispose();
  }
});
