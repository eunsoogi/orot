import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AttachmentChooserEnabled } from '../ConversationAttachmentChooser';
import { ConversationRecordingComposer } from '../ConversationRecordingComposer';
import * as fileNative from '../conversationFileNativeModule';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import { createConversationSessions } from '../conversationSessions';

/**
 * Mounts the ordinary composer with a draft and stages one synthetic UTF-8 TXT
 * file through the attachment sheet. Callers must mock
 * `conversationFileNativeModule`; no real file is picked or read.
 */
export async function renderStagedFileComposer(
  draftText: string,
  options?: Parameters<typeof createConversationSessions>[0],
) {
  jest.mocked(fileNative.pickConversationFile).mockResolvedValueOnce({
    id: 'synthetic-receipt',
    mediaType: 'text/plain',
    byteCount: 11,
  });
  const store = createConversationSessions(options);
  const id = store.getSnapshot().activeId;
  store.setDraft(id, draftText);
  const send = jest.fn<
    ReturnType<ConversationScreenProps['onSend']>,
    Parameters<ConversationScreenProps['onSend']>
  >(async () => ({ status: 'unavailable' }));
  const photo = {
    status: 'empty' as const,
    onSelect: jest.fn(),
    onRemove: jest.fn(),
  };
  const element = () => (
    <AttachmentChooserEnabled.Provider value>
      <ConversationRecordingComposer
        unified
        ordinaryEntry
        modelRevision={1}
        routeKey="overview"
        session={store.getSnapshot().sessions.find(item => item.id === id)!}
        store={store}
        send={send}
        onChangeText={value => store.setDraft(id, value)}
        compact={false}
        preflightError=""
        photo={photo}
      />
    </AttachmentChooserEnabled.Provider>
  );
  const view = await render(element());
  await fireEvent.press(screen.getByRole('button', { name: '첨부 항목 선택' }));
  const sheet = await screen.findByTestId('conversation-attachment-sheet');
  await fireEvent.press(screen.getByRole('button', { name: /^파일/ }));
  await act(async () => {
    await sheet.props.onDismiss();
  });
  await screen.findByTestId('conversation-file-selection');
  const draft = () =>
    store.getSnapshot().sessions.find(item => item.id === id)?.draft;
  /** Re-renders with the store's latest session, e.g. to show the busy stop control. */
  const refresh = () => view.rerender(element());
  return { store, id, view, draft, refresh, send };
}
