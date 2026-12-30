import { agreeOnDisclosureSheet } from '../../agent/execution/testSupport/consentSheet';
import '../testSupport/mockConversationFilePicker';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import type { ApiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderTypes';
import { photoSelection } from '../../providers/apiKey/testSupport/apiKeyPhotoSelection';
import { openSavedWebSettingsFixture } from '../../providers/selection/testSupport/SavedWebSearchRoundTrip.fixture';
import { verifiedAnthropicSettingsCatalog } from '../../providers/selection/testSupport/verifiedAnthropicSettingsCatalog';
import { isExactSelectedFilePermission } from '../../agent/execution/selectedFileConsentScope';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { AttachmentChooserEnabled } from '../ConversationAttachmentChooser';
import { ConversationRecordingComposer } from '../ConversationRecordingComposer';
import * as fileNative from '../conversationFileNativeModule';
import { conversationSelectedFilePorts } from '../conversationSelectedFileAuthorization';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import { createConversationSessions } from '../conversationSessions';
import { syntheticFileRead } from '../testSupport/approveSyntheticFile';

jest.mock('../../encounterReview/localEncounterProtection', () => ({
  bindLocalProtectedDataGeneration: jest.fn(),
}));

function renderComposer(
  store: ReturnType<typeof createConversationSessions>,
  modelRevision = 1,
  send: ConversationScreenProps['onSend'] = async () => ({
    status: 'unavailable',
  }),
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
        send={send}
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
    expect(await view.findByTestId('inference-disclosure-allow')).toHaveProp(
      'accessibilityLabel',
      '동의',
    );
    expect(await fixture.reloaded.read('conversation')).toBeNull();
    await agreeOnDisclosureSheet();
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

test('one Settings consent lets later files go without another question', async () => {
  jest.clearAllMocks();
  jest
    .mocked(bindLocalProtectedDataGeneration)
    .mockReturnValue(async current => current?.() ?? true);
  const { selected, descriptor, http } = photoSelection(
    'anthropic-api',
    'offline',
  );
  const fixture = openSavedWebSettingsFixture(selected);
  const authorization = jest
    .spyOn(conversationSelectedFilePorts, 'authorization')
    .mockResolvedValue({
      selected,
      current: () => true,
      subscribe: () => () => {},
    });
  jest.mocked(fileNative.pickConversationFile).mockResolvedValue({
    id: 'receipt-txt',
    mediaType: 'text/plain',
    byteCount: 11,
  });
  const consume = jest
    .mocked(fileNative.consumeVerifiedConversationFile)
    .mockResolvedValue(syntheticFileRead);
  const send = jest.fn<
    ReturnType<ConversationScreenProps['onSend']>,
    Parameters<ConversationScreenProps['onSend']>
  >(async () => ({
    status: 'answer',
    answer: 'Verified TXT answer.',
    citations: [],
  }));

  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  const draft = () =>
    store.getSnapshot().sessions.find(item => item.id === id)?.draft;
  store.setDraft(id, 'Summarize this note.');
  const composer = (settings?: ReactElement) => (
    <>
      {renderComposer(store, 1, send)}
      {settings}
    </>
  );
  const view = await render(composer());
  const pressSend = async () => {
    await fireEvent.press(view.getByTestId('rag-conversation-send'));
    await act(async () => {});
  };

  try {
    await stageFile(view);

    // Without the durable Settings consent nothing is read or sent.
    await pressSend();
    expect(
      await view.findByText(
        '설정의 기능별 모델에서 대화 모델을 선택해 저장을 누른 뒤, 외부 전송 동의 화면에서 동의하세요. 또는 첨부 파일을 제거해 주세요.',
      ),
    ).toBeTruthy();
    expect(consume).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(draft()).toBe('Summarize this note.');

    await provisionFileGrant(fixture, descriptor, view, composer);

    // The same send button now delivers it, with no question in between.
    await pressSend();
    expect(view.queryByRole('dialog')).toBeNull();
    expect(consume).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    const [question, previous, , observer] = send.mock.calls[0]!;
    expect(question).toBe('Summarize this note.');
    expect(previous).toEqual([]);
    expect(observer?.selectedLocalFile).toMatchObject({
      sourceId: 'receipt-txt',
      original: syntheticFileRead.original,
    });
    expect(view.queryByTestId('conversation-file-selection')).toBeNull();

    await view.rerender(composer());
    await stageFile(view);
    await act(async () => store.setDraft(id, 'And this one?'));
    await view.rerender(composer());
    send.mockImplementationOnce(async (_question, _history, _signal, ports) => {
      ports?.beforeModelRequest?.();
      return { status: 'failure', kind: 'validation_failed' };
    });
    await pressSend();
    // The read succeeded; the user needs the ordinary answer recovery, not
    // a misleading message claiming that the selected file was inaccessible.
    expect(
      await view.findByText(
        '답변을 확인하지 못해 표시하지 않았어요. 질문을 바꾸거나 다시 시도해 주세요.',
      ),
    ).toBeTruthy();
    expect(
      view.queryByText(
        '선택한 파일에 접근할 수 없어요. 이 기기에 저장된 파일을 다시 선택해 주세요.',
      ),
    ).toBeNull();
    expect(consume).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(2);
    // Neither the first file's question nor its answer became history.
    expect(send.mock.calls[1]!.slice(0, 2)).toEqual(['And this one?', []]);
    expect(http.requests).toHaveLength(0);
  } finally {
    await view.unmount();
    store.dispose();
    authorization.mockRestore();
    fixture.sql.close();
  }
});

test('a staged file stays with its own draft key when modelRevision changes', async () => {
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
    expect(view.getByTestId('conversation-file-selection')).toBeTruthy();
    expect(fileNative.invalidateConversationFileDraft).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId('conversation-file-remove'));
    expect(fileNative.removeConversationFile).toHaveBeenCalledWith(
      `conversation-file:${id}:overview:1`,
      'receipt-2',
    );
    expect(view.queryByTestId('conversation-file-selection')).toBeNull();
  } finally {
    view.unmount();
    store.dispose();
  }
});
