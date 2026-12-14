import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AttachmentChooserEnabled } from '../ConversationAttachmentChooser';
import { ConversationRecordingComposer } from '../ConversationRecordingComposer';
import * as fileNative from '../conversationFileNativeModule';
import { createConversationSessions } from '../conversationSessions';

jest.mock('../conversationFileNativeModule', () => ({
  hasConversationFilePicker: jest.fn(() => true),
  pickConversationFile: jest.fn(),
  removeConversationFile: jest.fn(async () => {}),
  invalidateConversationFileDraft: jest.fn(async () => {}),
  consumeVerifiedConversationFile: jest.fn(async () => null),
  conversationFileErrorCode: jest.fn((error: unknown) => {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';
    return code === 'UNSUPPORTED_TYPE' ||
      code === 'INVALID_SIZE' ||
      code === 'INVALID_CONTENT'
      ? code
      : 'UNAVAILABLE';
  }),
}));

jest.mock('../conversationDirectPhotoPorts', () => ({
  conversationDirectPhotoPorts: {
    hasPicker: jest.fn(() => true),
    pick: jest.fn(),
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));

test('stages a selected file from the attachment chooser, preserves draft text, blocks text-only send, and removes cleanly', async () => {
  jest.clearAllMocks();
  jest.mocked(fileNative.pickConversationFile).mockResolvedValueOnce({
    id: 'receipt-1',
    mediaType: 'application/pdf',
    byteCount: 2048,
  });
  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  store.setDraft(id, '작성 중인 질문');
  const send = jest.fn(async () => ({ status: 'unavailable' as const }));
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
        send={send}
        value={session.draft}
        busy={false}
        onChangeText={value => store.setDraft(id, value)}
        compact={false}
        preflightError=""
        photo={{
          status: 'empty',
          onSelect: jest.fn(),
          onRemove: jest.fn(),
        }}
      />
    </AttachmentChooserEnabled.Provider>,
  );

  try {
    await fireEvent.press(
      screen.getByRole('button', { name: '첨부 항목 선택' }),
    );
    const sheet = await screen.findByTestId('conversation-attachment-sheet');
    const filesRow = screen.getByRole('button', { name: /^파일/ });
    expect(filesRow).not.toBeDisabled();
    await fireEvent.press(filesRow);
    expect(fileNative.pickConversationFile).not.toHaveBeenCalled();

    await act(async () => {
      await sheet.props.onDismiss();
    });

    expect(fileNative.pickConversationFile).toHaveBeenCalledTimes(1);
    const chip = await screen.findByTestId('conversation-file-selection');
    expect(chip).toBeTruthy();
    expect(screen.getByText('PDF 파일 · 2 KB')).toBeTruthy();
    expect(
      store.getSnapshot().sessions.find(item => item.id === id)?.draft,
    ).toBe('작성 중인 질문');

    // Sending while a file is staged must not fall back to text-only delivery.
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    expect(send).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        '현재 선택한 모델은 파일 첨부를 지원하지 않아요. 파일을 지원하는 모델을 선택하거나 첨부 파일을 제거해 주세요.',
      ),
    ).toBeTruthy();

    // Removing the staged file releases native state and preserves draft text.
    await fireEvent.press(screen.getByTestId('conversation-file-remove'));
    expect(fileNative.removeConversationFile).toHaveBeenCalledWith(
      'conversation-file:' + id + ':overview:1',
      'receipt-1',
    );
    expect(screen.queryByTestId('conversation-file-selection')).toBeNull();
    expect(
      store.getSnapshot().sessions.find(item => item.id === id)?.draft,
    ).toBe('작성 중인 질문');
  } finally {
    view.unmount();
    store.dispose();
  }
});

test('reports unsupported format error without clearing draft text', async () => {
  jest.clearAllMocks();
  jest
    .mocked(fileNative.pickConversationFile)
    .mockRejectedValueOnce(
      Object.assign(new Error('bad'), { code: 'UNSUPPORTED_TYPE' }),
    );
  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  store.setDraft(id, '유지될 문장');
  const send = jest.fn(async () => ({ status: 'unavailable' as const }));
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
        send={send}
        value={session.draft}
        busy={false}
        onChangeText={value => store.setDraft(id, value)}
        compact={false}
        preflightError=""
        photo={{
          status: 'empty',
          onSelect: jest.fn(),
          onRemove: jest.fn(),
        }}
      />
    </AttachmentChooserEnabled.Provider>,
  );

  try {
    await fireEvent.press(
      screen.getByRole('button', { name: '첨부 항목 선택' }),
    );
    const sheet = await screen.findByTestId('conversation-attachment-sheet');
    await fireEvent.press(screen.getByRole('button', { name: /^파일/ }));
    await act(async () => {
      await sheet.props.onDismiss();
    });

    expect(
      await screen.findByText('PDF 또는 UTF-8 TXT 파일만 첨부할 수 있어요.'),
    ).toBeTruthy();
    expect(screen.queryByTestId('conversation-file-selection')).toBeNull();
    expect(
      store.getSnapshot().sessions.find(item => item.id === id)?.draft,
    ).toBe('유지될 문장');
    expect(send).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    store.dispose();
  }
});
