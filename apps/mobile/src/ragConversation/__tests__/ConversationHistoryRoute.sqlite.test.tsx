import { useSyncExternalStore } from 'react';
import { AppState, Dimensions, Text } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createNavigationController } from '../../navigation/navigationController';
import { ConversationHistoryRoute } from '../ConversationHistoryRoute';
import { ConversationScreen } from '../ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../ConversationSessionsContext';
import {
  originalWindow,
  windowSize,
} from '../testSupport/conversationHistoryDuoRoute';
import { createConversationSessions } from '../conversationSessions';
import { fixture } from '../testSupport/savedHistoryDisplayFixture';

test('the composer history command selects an existing saved session and returns to the same store', async () => {
  const f = await fixture(1);
  const listSessions = jest.fn(f.storage.listSessions);
  const send = jest.fn();
  const navigation = createNavigationController<
    'overview' | 'history' | 'transcript'
  >('overview');
  const previousPhase = AppState.currentState;
  AppState.currentState = 'active';
  let store!: ReturnType<typeof useConversationSessions>;
  function ComposerJourney() {
    store = useConversationSessions();
    const { currentRoute } = useSyncExternalStore(
      navigation.subscribe,
      navigation.getSnapshot,
    );
    return currentRoute.name === 'history' ? (
      <ConversationHistoryRoute
        store={store}
        ownership={{
          isCurrent: () =>
            navigation.getSnapshot().currentRoute === currentRoute,
          subscribe: navigation.subscribe,
        }}
        onOpenSelectedSession={() => navigation.push('transcript')}
        onBack={() => {
          navigation.reconcileNativeBack(currentRoute.key);
        }}
      />
    ) : (
      <ConversationScreen
        onBack={jest.fn()}
        onOpenHistory={() => navigation.push('history')}
        overviewContent={
          currentRoute.name === 'overview' ? (
            <Text testID="test-dashboard-body">Overview</Text>
          ) : undefined
        }
        onOpenSource={jest.fn()}
        onSend={send}
      />
    );
  }
  const ui = await render(
    <ConversationSessionsProvider
      options={{
        retention: f.retention,
        listSessions,
        restoreSession: f.strict,
        restoreSessionPage: f.strict,
        readSavedHistoryDisplay: f.reader,
      }}
    >
      <ComposerJourney />
    </ConversationSessionsProvider>,
  );
  try {
    expect(screen.getByTestId('test-dashboard-body')).toBeVisible();
    const original = store;
    await act(() => store.setDraft(1, 'Synthetic unsent draft'));
    await fireEvent.press(screen.getByTestId('conversation-composer-history'));
    await waitFor(() =>
      expect(
        screen.getByTestId('conversation-history-list').props.rows,
      ).toHaveLength(2),
    );
    const list = screen.getByTestId('conversation-history-list');
    const saved = list.props.rows.find((row: { id: number }) => row.id !== 1)!;
    const select = () =>
      list.props.onSelectSession({ nativeEvent: { id: saved.id } });

    // The native list can still deliver a queued callback after losing foreground.
    AppState.currentState = 'background';
    await act(select);
    expect(navigation.getSnapshot().currentRoute.name).toBe('history');
    expect(store.getSnapshot().activeId).toBe(1);
    AppState.currentState = 'active';
    expect(listSessions).toHaveBeenCalledTimes(1);
    await fireEvent(list, 'selectSession', { nativeEvent: { id: saved.id } });
    expect(navigation.getSnapshot().currentRoute.name).toBe('transcript');
    expect(store).toBe(original);
    expect(store.getSnapshot().activeId).toBe(saved.id);
    expect(await screen.findByText('Synthetic saved answer 0')).toBeTruthy();
    expect(
      store.getSnapshot().sessions.find(item => item.id === 1)?.draft,
    ).toBe('Synthetic unsent draft');

    // Delayed callbacks from the popped route cannot affect a newly selected draft.
    await act(() => store.select(1));
    await act(select);
    expect(store.getSnapshot().activeId).toBe(1);
    expect(f.strict).not.toHaveBeenCalled();
    expect(f.forbidden).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  } finally {
    await ui.unmount();
    AppState.currentState = previousPhase;
    f.f.close();
  }
});

test.each([390, 1400])(
  'new session returns from the owned history route at width %i',
  async width => {
    Dimensions.set({ window: windowSize(width) });
    const previousPhase = AppState.currentState;
    AppState.currentState = 'active';
    const store = createConversationSessions();
    const onBack = jest.fn(async () => false);
    const ui = await render(
      <ConversationHistoryRoute
        store={store}
        ownership={{ isCurrent: () => true, subscribe: () => () => {} }}
        onBack={onBack}
      />,
    );
    try {
      expect(
        Boolean(screen.queryByTestId('conversation-history-layout-secondary')),
      ).toBe(width === 1400);
      await fireEvent.press(screen.getByTestId('conversation-history-new'));
      expect(onBack).toHaveBeenCalledTimes(1);
      expect(store.getSnapshot().sessions).toHaveLength(2);
      expect(store.getSnapshot().activeId).toBe(2);

      // A real coordinator may temporarily decline a transition. Its false
      // acknowledgment releases the action without treating it as a successful pop.
      await fireEvent(
        screen.getByTestId('conversation-history-list'),
        'selectSession',
        { nativeEvent: { id: 1 } },
      );
      expect(onBack).toHaveBeenCalledTimes(2);
      expect(store.getSnapshot().activeId).toBe(1);
    } finally {
      await ui.unmount();
      store.dispose();
      AppState.currentState = previousPhase;
      Dimensions.set({ window: originalWindow });
    }
  },
);
