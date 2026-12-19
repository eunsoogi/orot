import { useSyncExternalStore, type ComponentProps } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ConversationOwnedComposer } from '../ConversationOwnedComposer';
import { ReferencePickerEnabled } from '../ConversationReferenceActions';
import * as fileNative from '../conversationFileNativeModule';
import { createConversationSessions } from '../conversationSessions';

type OwnedComposerProps = ComponentProps<typeof ConversationOwnedComposer>;

/**
 * Mounts the store-subscribed composer, as on screen, and stages one synthetic
 * TXT. Callers must mock `conversationFileNativeModule`; no real file is read.
 */
export async function renderOwnedFileComposer(
  draftText: string,
  onSend: OwnedComposerProps['onSend'],
  options?: Parameters<typeof render>[1],
) {
  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  store.setDraft(id, draftText);
  const receipt = {
    id: 'synthetic',
    mediaType: 'text/plain',
    byteCount: 11,
  } as const;
  jest.mocked(fileNative.pickConversationFile).mockResolvedValueOnce(receipt);
  // An idle photo control: no photo staged, nothing to clean up.
  const photo: OwnedComposerProps['controls']['photo'] = {
    status: 'empty',
    hasPhoto: false,
    pickerDisabled: false,
    cleanupPending: false,
    cleanupOwner: undefined,
    isCleanupCurrent: () => false,
    deliveryReady: false,
    deliveryMode: 'ocr',
    onSelect: jest.fn(),
    onRemove: jest.fn(),
    onRetryCleanup: jest.fn(),
  };
  function Host() {
    const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
    return (
      <ReferencePickerEnabled.Provider value>
        <ConversationOwnedComposer
          session={snapshot.sessions.find(s => s.id === snapshot.activeId)!}
          store={store}
          controls={{
            photo,
            status: '',
            trailingAction: undefined,
            restart: undefined,
          }}
          referenceRevision={1}
          referenceRouteKey="overview"
          compact={false}
          preflightError=""
          onSend={onSend}
        />
      </ReferencePickerEnabled.Provider>
    );
  }
  const view = await render(<Host />, options);
  await fireEvent.press(screen.getByRole('button', { name: '첨부 항목 선택' }));
  const sheet = await screen.findByTestId('conversation-attachment-sheet');
  await fireEvent.press(screen.getByRole('button', { name: /^파일/ }));
  await act(async () => {
    await sheet.props.onDismiss();
  });
  await screen.findByTestId('conversation-file-selection');
  const draftOf = (sessionId = id) =>
    store.getSnapshot().sessions.find(s => s.id === sessionId)?.draft;
  return { store, id, view, draftOf, receipt };
}
