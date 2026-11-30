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
import { conversationHistoryPageOption } from '../../aiFeatures/integration/conversationHistoryPageOption';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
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
  const model = { providerId: provider.id, modelId: option.modelId };
  const now = '2026-11-16T00:00:00.000Z';
  const original = await fixture.storage.continuousSession(
    model,
    'synthetic-canonical',
    now,
    new AbortController().signal,
  );
  await fixture.storage.startRequest({
    id: 'synthetic-turn',
    sessionId: original.id,
    sessionVersion: original.version,
    question: 'Synthetic saved question',
    createdAt: now,
  });
  await fixture.storage.append({
    id: 'synthetic-turn',
    sessionId: original.id,
    createdAt: now,
    question: 'Synthetic saved question',
    answer: 'Synthetic saved answer',
    providerId: provider.id,
    modelId: option.modelId,
    status: 'complete',
    sources: [],
    citations: [],
  });
  const originalRead = fixture.storage.readSessionPresentationMany;
  const presentation = jest
    .spyOn(fixture.storage, 'readSessionPresentationMany')
    .mockRejectedValueOnce(
      new Error('Synthetic protected first-page rejection'),
    )
    .mockImplementation((...args) => originalRead(...args));
  const openStorage = async () => fixture.storage;
  const loadLocalData = async () =>
    ({
      openConversationArtifactStorage: openStorage,
    }) as AiFeatureLocalData;
  const options = continuousSessionOption(
    selection,
    async () => fixture.storage,
    () => providerId => (providerId === provider.id ? () => true : null),
  );
  const store = createConversationSessions({
    ...fixture.options,
    ...options,
    restoreSessionPage: conversationHistoryPageOption(
      { loadLocalData, registry: fixture.registry },
      openStorage,
    ),
    readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(openStorage),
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
    expect(lease).toBe(original.id);
    expect(presentation).toHaveBeenCalledTimes(1);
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
    expect(await screen.findByText('Synthetic saved answer')).toBeTruthy();
    expect(presentation).toHaveBeenCalledTimes(2);
    expect(selection).toHaveBeenCalledTimes(1);
    expect(generate).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    store.dispose();
    fixture.store.dispose();
    fixture.close();
  }
});
