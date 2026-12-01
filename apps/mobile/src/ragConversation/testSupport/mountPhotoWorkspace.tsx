import { act, render } from '@testing-library/react-native';
import { chatGPTPlanNativeBridge } from '../../providers/openai';
import { ConversationScreen } from '../ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../ConversationSessionsContext';
import type { ConversationSessions } from '../conversationSessionTypes';
import { directPhotoComposerFixture } from './directPhotoComposerFixture';

/** Mount the production listener against an isolated store and synthetic bridge. */
export async function mountPhotoWorkspace(
  beforeWrite?: () => Promise<void>,
  deleteAfterCommit = false,
) {
  const f = await directPhotoComposerFixture({
    externalBridge: chatGPTPlanNativeBridge,
    beforeWrite,
  });
  const options = f.createOptions();
  const write = options.writeDirectPhotoReply;
  const mountedOptions = {
    ...options,
    writeDirectPhotoReply:
      deleteAfterCommit && write
        ? async (...args: Parameters<typeof write>) => {
            const proof = await write(...args);
            await f.database.execute(
              'DELETE FROM conversation_direct_photo_replies WHERE id = ?',
              [args[2].id],
            );
            return proof;
          }
        : write,
  };
  let store!: ConversationSessions;
  function MountedScreen() {
    store = useConversationSessions();
    return (
      <ConversationScreen
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
        onSend={jest.fn()}
      />
    );
  }
  const view = await render(
    <ConversationSessionsProvider options={mountedOptions}>
      <MountedScreen />
    </ConversationSessionsProvider>,
  );
  await act(() =>
    store.attachExisting('selected', 0, '2026-10-05T00:00:00.000Z'),
  );
  const session = () =>
    store
      .getSnapshot()
      .sessions.find(row => row.id === store.getSnapshot().activeId);
  const pendingID = () =>
    session()?.currentDisplayMessages?.find(row => row.deliveryPending)
      ?.directPhotoTurnId;
  return {
    pendingID,
    session,
    read: () =>
      options.readSavedHistoryDisplay?.(
        'selected',
        0,
        new AbortController().signal,
      ),
    replace: () => act(() => store.create()),
    retire: () => act(() => f.retire()),
    close: async () => {
      await view.unmount();
      f.close();
    },
  };
}
