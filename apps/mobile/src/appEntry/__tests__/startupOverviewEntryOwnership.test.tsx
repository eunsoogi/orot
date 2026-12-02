import { useEffect } from 'react';
import { AppState, Text } from 'react-native';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import type { SqlDatabase } from '@orot/storage';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';
import { AssistantAppearanceProvider } from '../../assistantAppearance/AssistantAppearanceProvider';
import { GatedReminderDeliveryHost } from '../../assistantAppearance/GatedReminderDeliveryHost';
import { appearanceStore } from '../../assistantAppearance/appearanceStore';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../appointmentReminders/AppointmentReminderContext';
import { consumeDailyReminderTarget } from '../../appointmentReminders/nativeReminderBridge';
import { dailyReminderIntentStore } from '../../appointmentReminders/dailyReminderIntentStore';
import { createNavigationController } from '../../navigation/navigationController';
import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';
import { useAppRootTab } from '../../routes/useAppRootTab';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { useOverviewMetrics } from '../../routes/overview/useOverviewMetrics';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import {
  prepareStartupOverviewProjection,
  type StartupOverviewLoan,
} from '../../storage/startupOverviewProjection';
import { rootURLBridge } from '../rootURLBridge';

jest.unmock('../useStartupMinimumDisplay');

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../assistantAppearance/appearanceStore');
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(async () => 'published'),
}));
jest.mock('../../storage/startupOverviewProjection', () => ({
  prepareStartupOverviewProjection: jest.fn(),
}));
jest.mock('../rootURLBridge', () => ({
  rootURLBridge: {
    peek: jest.fn(),
    acknowledge: jest.fn(),
    subscribe: jest.fn(() => () => {}),
  },
}));
jest.mock('../../appointmentReminders/nativeReminderBridge', () => ({
  appointmentReminderPort: {
    readSelection: jest.fn(async () => null),
    authorizationStatus: jest.fn(async () => 'authorized'),
    replace: jest.fn(async () => undefined),
  },
  consumeAppointmentReminderTarget: jest.fn(async () => null),
  consumeDailyReminderTarget: jest.fn(async () => null),
  acknowledgeDailyReminderTarget: jest.fn(),
  subscribeAppointmentReminderOpened: jest.fn(() => () => {}),
}));
jest.mock('../../appointmentReminders/dailyReminderIntentStore', () => ({
  dailyReminderIntentStore: { read: jest.fn(), write: jest.fn(async () => {}) },
}));
jest.mock('../../replyNotifications/nativeReplyNotifications', () => ({
  nativeReplyNotifications: () => ({
    consumeTarget: async () => null,
    clear: async () => {},
  }),
}));

function Metrics() {
  const metrics = useOverviewMetrics();
  return (
    <Text>
      {metrics.quantityTruncated
        ? 'unexpected startup projection'
        : metrics.state}
    </Text>
  );
}

test('cold Records URL wins explicit entry once and retires an unfinished Overview handoff', async () => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  jest.useFakeTimers({ now: new Date(2026, 0, 15, 12) });
  const owner = {} as SqlDatabase;
  jest.mocked(appearanceStore.load).mockImplementation(async configured => {
    configured?.(owner);
    return { avatar: 'neutral', name: null };
  });
  const confirm = jest.fn(async () => true);
  let resolve!: (value: StartupOverviewLoan | undefined) => void;
  const pending = new Promise<StartupOverviewLoan | undefined>(callback => {
    resolve = callback;
  });
  const prepare = jest.mocked(prepareStartupOverviewProjection);
  prepare.mockReturnValue(pending);
  let pendingURL: unknown = {
    id: 'synthetic-cold-url',
    destination: 'records',
  };
  jest.mocked(rootURLBridge.peek).mockImplementation(async () => pendingURL);
  jest.mocked(rootURLBridge.acknowledge).mockImplementation(async () => {
    pendingURL = null;
  });
  const controller = createNavigationController<AppNavigationRoute>('root');
  const guard = jest.fn(async () => true);
  controller.registerLeaveGuard(
    controller.getSnapshot().currentRoute.key,
    guard,
  );
  const runtime = createAppointmentReminderRuntime(
    async () => createAppointmentStore([]).repository,
  );
  const mounted = jest.fn();
  const switched = jest.fn();
  let select!: ReturnType<typeof useAppRootTab>['selectActiveTab'];
  function Shell() {
    const root = useAppRootTab();
    select = root.selectActiveTab;
    useEffect(() => {
      mounted();
    }, []);
    return (
      <>
        <Text>{root.activeTab}</Text>
        <ConversationOverviewVisibility.Provider
          value={root.activeTab === 'overview'}
        >
          <Metrics />
        </ConversationOverviewVisibility.Provider>
        <GatedReminderDeliveryHost
          controller={controller}
          selectTab={tab => {
            switched(tab);
            root.selectActiveTab(tab);
          }}
          capturePromptTab={root.capturePromptTab}
        />
      </>
    );
  }
  const started = Date.now();
  const view = await render(
    <AssistantAppearanceProvider holdForInitialOverview>
      <AppointmentReminderProvider runtime={runtime}>
        <Shell />
      </AppointmentReminderProvider>
    </AssistantAppearanceProvider>,
  );
  try {
    await act(async () => {});
    await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1), {
      timeout: 1000,
    });
    const preparedController = prepare.mock.calls[0]![3];
    await act(async () => {
      jest.advanceTimersByTime(1999 - (Date.now() - started));
    });
    expect(screen.getByTestId('startup-surface')).toBeVisible();
    expect(mounted).not.toHaveBeenCalled();
    expect(rootURLBridge.peek).not.toHaveBeenCalled();
    expect(consumeDailyReminderTarget).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    await waitFor(() => expect(screen.getByText('records')).toBeVisible());
    expect(screen.queryByTestId('startup-surface')).toBeNull();
    expect(screen.getByTestId('startup-retained-scene')).toHaveProp(
      'pointerEvents',
      'auto',
    );
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(switched.mock.calls).toEqual([['records']]);
    expect(rootURLBridge.acknowledge).toHaveBeenCalledTimes(1);
    expect(rootURLBridge.acknowledge).toHaveBeenCalledWith(
      'synthetic-cold-url',
    );
    expect(dailyReminderIntentStore.write).not.toHaveBeenCalled();
    expect(preparedController.signal.aborted).toBe(true);
    await act(async () =>
      resolve({
        snapshot: {
          selection: ['steps'],
          chart: { metrics: {}, quantityTruncated: true },
        },
        confirm,
        current: () => true,
      }),
    );
    expect(screen.queryByText('unexpected startup projection')).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
    await act(async () => select('overview'));
    await waitFor(() => expect(readIsolatedOverview).toHaveBeenCalledTimes(1));
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(switched.mock.calls).toEqual([['records']]);
    expect(rootURLBridge.acknowledge).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('unexpected startup projection')).toBeNull();
  } finally {
    await view.unmount();
    AppState.currentState = phase;
    jest.useRealTimers();
  }
});
