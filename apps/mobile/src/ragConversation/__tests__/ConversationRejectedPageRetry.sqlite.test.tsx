import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { useSyncExternalStore } from 'react';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { t } from '../../i18n';
import { ConversationHistory } from '../ConversationHistory';
import { conversationHistoryRecoveryProps } from '../conversationHistoryRecoveryProps';
import {
  createConversationSessions,
  type ConversationSessions,
} from '../conversationSessions';
import { setup } from '../testSupport/continuousSessionFixture';

function History({ store }: { store: ConversationSessions }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const session = state.sessions.find(row => row.id === state.activeId)!;
  return (
    <ConversationHistory
      {...conversationHistoryRecoveryProps(session, store)}
      messages={session.messages}
      pendingMessage={null}
      error={session.error}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />
  );
}

test('a rejected protected first page retries the same canonical owner without dispatch', async () => {
  const fixture = await setup();
  const generate = jest.fn(async () => {
    throw new Error('Unexpected model execution');
  });
  const provider = new AppleFoundationModelsProvider({
    getAvailability: async () => ({ status: 'available' }),
    generate,
    async *stream() {
      throw new Error('Unexpected model execution');
    },
    cancel: jest.fn(),
  });
  const option = { ...createAppleSelectionOption('available'), provider };
  const selection = jest.fn(async () => ({
    status: 'ready' as const,
    selection: { providerId: provider.id, modelId: option.modelId },
    provider,
    modelId: option.modelId,
    option,
    remoteProcessing: false,
    recipient: 'Synthetic',
  }));
  const originalRead = fixture.storage.listTimeline;
  const page = jest
    .spyOn(fixture.storage, 'listTimeline')
    .mockRejectedValueOnce(
      new Error('Synthetic protected first-page rejection'),
    )
    .mockImplementation((...args) => originalRead(...args));
  const options = continuousSessionOption(
    selection,
    async () => fixture.storage,
    () => providerId => (providerId === provider.id ? () => true : null),
  );
  const store = createConversationSessions({
    ...fixture.options,
    ...options,
    readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
      async () => fixture.storage,
    ),
  });
  const view = await render(<History store={store} />);
  try {
    await act(async () => {
      store.setRootConversationVisible(true);
      await store.synchronizeModel();
    });
    await waitFor(() =>
      expect(
        screen.getByText(t('ragConversation.history.retryRestore')),
      ).toBeTruthy(),
    );
    const id = store.getSnapshot().activeId;
    const lease = store.toolSourceSessionId(id);
    expect(lease).toBeTruthy();
    expect(page).toHaveBeenCalledTimes(1);
    await fireEvent.press(
      screen.getByText(t('ragConversation.history.retryRestore')),
    );
    await waitFor(() =>
      expect(
        screen.queryByText(t('ragConversation.history.retryRestore')),
      ).toBeNull(),
    );
    await waitFor(() =>
      expect(
        store.getSnapshot().sessions.find(row => row.id === id)?.restoreFailed,
      ).toBe(false),
    );
    expect(store.getSnapshot().activeId).toBe(id);
    expect(store.toolSourceSessionId(id)).toBe(lease);
    expect(page).toHaveBeenCalledTimes(3);
    expect(selection).toHaveBeenCalledTimes(1);
    expect(generate).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    store.dispose();
    fixture.store.dispose();
    fixture.close();
  }
});
