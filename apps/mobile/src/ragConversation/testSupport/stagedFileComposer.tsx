import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AttachmentChooserEnabled } from '../ConversationAttachmentChooser';
import { ConversationRecordingComposer } from '../ConversationRecordingComposer';
import * as fileNative from '../conversationFileNativeModule';
import { createConversationSessions } from '../conversationSessions';

/**
 * Mounts the ordinary composer with a draft and stages one synthetic UTF-8 TXT
 * file through the attachment sheet. Callers must mock
 * `conversationFileNativeModule`; no real file is picked or read.
 */
export async function renderStagedFileComposer(draftText: string) {
  jest.mocked(fileNative.pickConversationFile).mockResolvedValueOnce({
    id: 'synthetic-receipt',
    mediaType: 'text/plain',
    byteCount: 11,
  });
  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  store.setDraft(id, draftText);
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
  return { store, id, view, draft };
}
