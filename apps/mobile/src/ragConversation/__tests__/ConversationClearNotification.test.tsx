import { useSyncExternalStore } from 'react';
import { AppState, Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../ConversationSessionsContext';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import { notifyConversationVisibilityChanged } from '../../storage/conversationVisibilityEvents';
import { reconcileStoredConversationPhotos } from '../conversationStoredPhotos';

jest.mock('../conversationStoredPhotos', () => ({
  ...jest.requireActual('../conversationStoredPhotos'),
  reconcileStoredConversationPhotos: jest.fn().mockResolvedValue(true),
}));

function SessionView() {
  const store = useConversationSessions();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return (
    <Text onPress={() => store.setDraft(state.activeId, 'private draft')}>
      {state.sessions[0]?.draft || 'empty'}
    </Text>
  );
}

test('committed local-data clear removes the app-owned conversation draft from mounted UI', async () => {
  await render(
    <ConversationSessionsProvider>
      <SessionView />
    </ConversationSessionsProvider>,
  );
  await act(() => {
    screen.getByText('empty').props.onPress();
  });
  expect(screen.getByText('private draft')).toBeTruthy();
  await act(() => {
    notifyLocalDataCleared();
  });
  expect(screen.queryByText('private draft')).toBeNull();
  expect(screen.getByText('empty')).toBeTruthy();
});

function AnswerView() {
  const store = useConversationSessions();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return (
    <Text
      onPress={() => {
        store.setDraft(state.activeId, 'question');
        store.send(state.activeId, async () => ({
          status: 'answer',
          answer: 'private answer',
          citations: [],
        }));
      }}
    >
      {state.sessions[0]?.messages.at(-1)?.content ?? 'empty'}
    </Text>
  );
}

test('committed source removal clears visible conversation content through the app provider', async () => {
  await render(
    <ConversationSessionsProvider>
      <AnswerView />
    </ConversationSessionsProvider>,
  );
  await act(async () => {
    screen.getByText('empty').props.onPress();
  });
  expect(screen.getByText('private answer')).toBeTruthy();
  await act(() => {
    notifyLocalSourceDeleted();
  });
  expect(screen.queryByText('private answer')).toBeNull();
  expect(screen.getByText('empty')).toBeTruthy();
});

test('foreground preserves the settled conversation and retries only unconfirmed photo reconciliation', async () => {
  const reconcile = jest.mocked(reconcileStoredConversationPhotos);
  reconcile.mockClear();
  const retryConfirmedPhotoCleanup = jest.fn().mockResolvedValue(undefined);
  const appState = jest.spyOn(AppState, 'addEventListener');
  try {
    await render(
      <ConversationSessionsProvider options={{ retryConfirmedPhotoCleanup }}>
        <SessionView />
      </ConversationSessionsProvider>,
    );
    await act(() => {
      screen.getByText('empty').props.onPress();
    });
    const draft = screen.getByText('private draft');
    const listeners = appState.mock.calls
      .filter(([event]) => event === 'change')
      .map(([, listener]) => listener);
    expect(listeners.length).toBeGreaterThan(0);
    const foreground = async () =>
      act(async () => {
        for (const phase of ['background', 'active'] as const)
          for (const listener of listeners) listener(phase);
      });

    expect(retryConfirmedPhotoCleanup).toHaveBeenCalledTimes(1);
    await foreground();
    expect(retryConfirmedPhotoCleanup).toHaveBeenCalledTimes(2);
    expect(screen.getByText('private draft')).toBe(draft);
    expect(reconcile).toHaveBeenCalledTimes(1);

    reconcile.mockResolvedValueOnce(false);
    await act(async () => notifyConversationVisibilityChanged());
    expect(reconcile).toHaveBeenCalledTimes(2);
    expect(retryConfirmedPhotoCleanup).toHaveBeenCalledTimes(3);
    await foreground();
    expect(reconcile).toHaveBeenCalledTimes(3);
    await foreground();
    expect(reconcile).toHaveBeenCalledTimes(3);
    expect(retryConfirmedPhotoCleanup).toHaveBeenCalledTimes(5);
  } finally {
    appState.mockRestore();
  }
});
