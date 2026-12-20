import '../testSupport/mockConversationFilePicker';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import type { ApiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderTypes';
import { photoSelection } from '../../providers/apiKey/testSupport/apiKeyPhotoSelection';
import { openSavedWebSettingsFixture } from '../../providers/selection/testSupport/SavedWebSearchRoundTrip.fixture';
import { verifiedAnthropicSettingsCatalog } from '../../providers/selection/testSupport/verifiedAnthropicSettingsCatalog';
import { isExactSelectedFilePermission } from '../../agent/execution/selectedFileConsentScope';
import { AttachmentChooserEnabled } from '../ConversationAttachmentChooser';
import { ConversationRecordingComposer } from '../ConversationRecordingComposer';
import * as fileNative from '../conversationFileNativeModule';
import { conversationSelectedFilePorts } from '../conversationSelectedFileAuthorization';
import { createConversationSessions } from '../conversationSessions';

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

async function stageFile(view: Awaited<ReturnType<typeof render>>) {
  await fireEvent.press(view.getByRole('button', { name: '첨부 항목 선택' }));
  const sheet = await view.findByTestId('conversation-attachment-sheet');
  await fireEvent.press(view.getByRole('button', { name: /^파일/ }));
  await act(async () => {
    await sheet.props.onDismiss();
  });
  await view.findByTestId('conversation-file-selection');
}

async function provisionFileGrant(
  fixture: ReturnType<typeof openSavedWebSettingsFixture>,
  descriptor: ApiKeyProviderDescriptor,
  view: Awaited<ReturnType<typeof render>>,
  composer: (settings?: ReactElement) => ReactElement,
) {
  const { option, requests } = await verifiedAnthropicSettingsCatalog(
    fixture,
    descriptor,
    'Claude Sonnet',
  );
  await view.rerender(composer(fixture.selectionView(false, option)));
  try {
    await fireEvent.press(view.getByTestId('provider-option-0'));
    expect(view.queryByTestId('settings-consent-selected-file')).toBeNull();
    await fireEvent.press(view.getByTestId('provider-selection-confirm'));
    const choice = await view.findByTestId('settings-consent-selected-file');
    expect(choice).toHaveProp('value', false);
    await fireEvent(choice, 'valueChange', true);
    expect(await fixture.reloaded.read('conversation')).toBeNull();
    await fireEvent.press(view.getByTestId('inference-disclosure-allow'));
    await waitFor(() => expect(fixture.commit).toHaveBeenCalledTimes(1));
    const saved = await fixture.reloaded.read('conversation');
    expect(saved?.identity).toMatchObject({
      ...fixture.selection,
      recipient: fixture.recipient,
    });
    expect(saved?.permissions.some(isExactSelectedFilePermission)).toBe(true);
    expect(requests.map(request => request.method)).toEqual(['GET']);
  } finally {
    await view.rerender(composer());
  }
}

test('requires Settings selected-file consent, confirms per send, consumes utf8Text once, and commits answer', async () => {
  jest.clearAllMocks();
  const { selected, descriptor, http } = photoSelection('anthropic-api', {
    status: 200,
    json: {
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'Verified TXT answer.' }],
      stop_reason: 'end_turn',
    },
  });
  const fixture = openSavedWebSettingsFixture(selected);
  const authorization = jest.spyOn(
    conversationSelectedFilePorts,
    'authorization',
  );
  const confirm = jest.spyOn(conversationSelectedFilePorts, 'confirm');
  jest.mocked(fileNative.pickConversationFile).mockResolvedValueOnce({
    id: 'receipt-txt',
    mediaType: 'text/plain',
    byteCount: 11,
  });
  authorization.mockResolvedValue({
    selected,
    current: () => true,
    subscribe: () => () => {},
  });

  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  store.setDraft(id, 'Summarize this note.');
  const composer = (settings?: ReactElement) => (
    <>
      {renderComposer(store, 1)}
      {settings}
    </>
  );
  const view = await render(composer());

  try {
    await stageFile(view);

    // 1. Missing durable Settings consent blocks send without consuming native file.
    await fireEvent.press(view.getByTestId('rag-conversation-send'));
    expect(
      await view.findByText(
        '설정의 기능별 모델에서 대화 모델을 선택해 저장을 누른 뒤, 외부 전송 동의에서 파일 전송을 허용하세요. 또는 첨부 파일을 제거해 주세요.',
      ),
    ).toBeTruthy();
    expect(fileNative.consumeVerifiedConversationFile).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(http.requests).toHaveLength(0);

    await provisionFileGrant(fixture, descriptor, view, composer);
    // Settings consent does not authorize an individual send.
    confirm.mockResolvedValueOnce(false);
    await fireEvent.press(view.getByTestId('rag-conversation-send'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(http.requests).toHaveLength(0);
    expect(fileNative.consumeVerifiedConversationFile).not.toHaveBeenCalled();
    expect(view.getByTestId('conversation-file-selection')).toBeTruthy();
    expect(
      store.getSnapshot().sessions.find(item => item.id === id)?.draft,
    ).toBe('Summarize this note.');

    // A refusal must not overwrite a newer question owned by the same editor.
    confirm.mockImplementationOnce(async () => {
      store.setDraft(id, 'Newer question');
      return false;
    });
    await fireEvent.press(view.getByTestId('rag-conversation-send'));
    expect(
      store.getSnapshot().sessions.find(item => item.id === id)?.draft,
    ).toBe('Newer question');
    expect(fileNative.consumeVerifiedConversationFile).not.toHaveBeenCalled();

    expect(http.requests).toHaveLength(0);

    // 3. User approves -> consumes verified UTF-8 text and sends non-empty Anthropic document.
    confirm.mockResolvedValueOnce(true);
    jest
      .mocked(fileNative.consumeVerifiedConversationFile)
      .mockResolvedValueOnce({
        mediaType: 'text/plain',
        base64: 'SGVsbG8gd29ybGQ=',
        byteCount: 11,
        utf8Text: 'Hello world',
      });
    await fireEvent.press(view.getByTestId('rag-conversation-send'));
    await act(async () => {});

    expect(fileNative.consumeVerifiedConversationFile).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(http.requests).toHaveLength(1);
    const content = JSON.parse(http.requests[0]!.body!).messages[0].content;
    expect(content[1].text).toBe('Newer question');
    expect(content[0]).toEqual({
      type: 'document',
      source: {
        type: 'text',
        media_type: 'text/plain',
        data: 'Hello world',
      },
    });
    expect(view.queryByTestId('conversation-file-selection')).toBeNull();
    await waitFor(() => {
      const messages =
        store.getSnapshot().sessions.find(item => item.id === id)?.messages ??
        [];
      expect(messages.some(m => m.content === 'Verified TXT answer.')).toBe(
        true,
      );
    });
  } finally {
    await view.unmount();
    store.dispose();
    authorization.mockRestore();
    confirm.mockRestore();
    fixture.sql.close();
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
    await stageFile(view);
    await view.rerender(renderComposer(store, 2));
    expect(fileNative.invalidateConversationFileDraft).toHaveBeenCalledWith(
      `conversation-file:${id}:overview:1`,
    );
    expect(view.queryByTestId('conversation-file-selection')).toBeNull();
  } finally {
    view.unmount();
    store.dispose();
  }
});
