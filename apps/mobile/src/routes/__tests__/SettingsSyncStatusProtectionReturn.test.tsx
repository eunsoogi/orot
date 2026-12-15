import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { useNavigationLeaveStateRegistration } from '../../navigation';
import { SettingsSyncStatusRoute } from '../SettingsSyncStatusRoute';
import { emptyCalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import type { HealthKitAutoSyncFeature } from '../../healthkit/autoSyncCheckpoint';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
const calendarSync = {
  ...emptyCalendarAutoSyncState,
  refresh: jest.fn(async () => {}),
  requestAccess: jest.fn(async () => 'fullAccess' as const),
};
let mockBridgeAvailable = true;
const mockNative = {
  isForeground: () => AppState.currentState === 'active',
  confirmAvailable: jest.fn(async () => true),
  subscribeToLoss: jest.fn(
    (_loss: () => void, _foregroundOnly: boolean, _unlock: () => void) =>
      () => {},
  ),
};
jest.mock('../../storage/nativeProtectedData', () => ({
  createNativeProtectedDataWitness: () =>
    mockBridgeAvailable ? mockNative : null,
}));

test('ordinary return retains the checkpoint; only native lock and positive reproof replace it', async () => {
  const phases = new Set<(state: AppStateStatus) => void>();
  const events = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, handler) => {
      phases.add(handler);
      return {
        remove: () => {
          phases.delete(handler);
        },
      };
    });
  const original = AppState.currentState;
  AppState.currentState = 'active';
  let release!: (features: readonly HealthKitAutoSyncFeature[]) => void;
  const loadSelection = jest
    .fn(async (): Promise<readonly HealthKitAutoSyncFeature[]> => [
      'medications',
    ])
    .mockResolvedValueOnce(['sleep'])
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          release = resolve;
        }),
    )
    .mockResolvedValueOnce(['medications']);
  const loadStatus = jest.fn(async () => ({
    status: 'complete' as const,
    updatedAt: '2038-12-16T05:00:00.000Z',
  }));
  const view = await render(
    <SettingsSyncStatusRoute
      calendarSync={calendarSync}
      loadSelection={loadSelection}
      loadStatus={loadStatus}
    />,
  );
  const setPhase = (next: AppStateStatus) => {
    AppState.currentState = next;
    phases.forEach(handler => handler(next));
  };
  try {
    const first = await screen.findByTestId('settings-sync-selected-features');
    expect(first).toHaveTextContent('수면');
    await act(async () => {
      setPhase('inactive');
      setPhase('background');
      setPhase('active');
    });
    expect(screen.getByTestId('settings-sync-selected-features')).toBe(first);
    expect(loadSelection).toHaveBeenCalledTimes(1);
    expect(loadStatus).toHaveBeenCalledTimes(1);

    const [lock, foregroundOnly, unlock] =
      mockNative.subscribeToLoss.mock.calls[0]!;
    expect(foregroundOnly).toBe(false);
    await act(async () => lock());
    expect(screen.queryByTestId('settings-sync-selected-features')).toBeNull();
    mockNative.confirmAvailable.mockResolvedValueOnce(false);
    await act(async () => unlock());
    expect(loadStatus).toHaveBeenCalledTimes(1);
    await act(async () => unlock());
    expect(loadSelection).toHaveBeenCalledTimes(2);
    await act(async () => lock());
    await act(async () => unlock());
    expect(
      await screen.findByTestId('settings-sync-selected-features'),
    ).not.toHaveTextContent('수면');
    await act(async () => release(['sleep']));
    expect(
      screen.getByTestId('settings-sync-selected-features'),
    ).not.toHaveTextContent('수면');
    expect(loadSelection).toHaveBeenCalledTimes(3);
    expect(loadStatus).toHaveBeenCalledTimes(3);
  } finally {
    await view.unmount();
    events.mockRestore();
    AppState.currentState = original;
  }
});

test('missing iOS bridge cannot open either Sync checkpoint reader', async () => {
  expect(Platform.OS).toBe('ios');
  mockBridgeAvailable = false;
  const loadSelection = jest.fn(async () => []);
  const loadStatus = jest.fn(async () => null);
  try {
    await render(
      <SettingsSyncStatusRoute
        calendarSync={calendarSync}
        loadSelection={loadSelection}
        loadStatus={loadStatus}
      />,
    );
    expect(screen.getByTestId('settings-sync-status-protection')).toBeVisible();
    expect(useNavigationLeaveStateRegistration).toHaveBeenLastCalledWith(
      expect.objectContaining({ canLeave: true, hasOngoingOperation: false }),
    );
    expect(loadSelection).not.toHaveBeenCalled();
    expect(loadStatus).not.toHaveBeenCalled();
  } finally {
    mockBridgeAvailable = true;
  }
});

async function actWithSyncErrors(work: () => void | Promise<void>) {
  try {
    await act(work);
  } catch (error) {
    if (!(error instanceof AggregateError)) throw error;
    throw new Error(
      error.errors
        .map(reason =>
          reason instanceof Error ? reason.stack : String(reason),
        )
        .join('\n'),
    );
  }
}

test('a held manual checkpoint cannot republish after actual lock or exact route retirement', async () => {
  const removeAppStateListener = jest.fn();
  const stateListener = jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: removeAppStateListener });
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  mockNative.confirmAvailable.mockResolvedValue(true);
  mockNative.subscribeToLoss.mockClear();
  let retained = true;
  const routeListeners = new Set<() => void>();
  const notify = () => routeListeners.forEach(listener => listener());
  const ownership = {
    isCurrent: () => retained,
    isRetained: () => retained,
    subscribe(listener: () => void) {
      routeListeners.add(listener);
      return () => {
        routeListeners.delete(listener);
      };
    },
  };
  const loadSelection = jest.fn(async () => ['sleep'] as const);
  let release!: (snapshot: { status: 'complete'; updatedAt: string }) => void;
  const loadStatus = jest
    .fn(async () => null as { status: 'complete'; updatedAt: string } | null)
    .mockResolvedValueOnce(null)
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          release = resolve;
        }),
    )
    .mockResolvedValueOnce(null);
  const retrySync = jest.fn(async () => ({
    status: 'complete' as const,
    attemptedFeatures: ['sleep'] as const,
  }));
  const view = await render(
    <SettingsSyncStatusRoute
      calendarSync={calendarSync}
      ownership={ownership}
      loadSelection={loadSelection}
      loadStatus={loadStatus}
      retrySync={retrySync}
    />,
  );
  try {
    await screen.findByTestId('settings-sync-selected-features');
    const pressing = fireEvent.press(screen.getByTestId('settings-sync-retry'));
    await pressing;
    await waitFor(() => expect(loadStatus).toHaveBeenCalledTimes(2));
    const [lock, , unlock] = mockNative.subscribeToLoss.mock.calls[0]!;
    await actWithSyncErrors(async () => {
      lock();
      unlock();
      unlock();
    });
    await screen.findByTestId('settings-sync-selected-features');
    expect(removeAppStateListener).toHaveBeenCalled();
    expect(loadStatus).toHaveBeenCalledTimes(3);
    expect(loadSelection).toHaveBeenCalledTimes(2);
    await actWithSyncErrors(async () =>
      release({ status: 'complete', updatedAt: '2038-12-16T05:00:00.000Z' }),
    );
    expect(screen.queryByTestId('settings-sync-attempted-features')).toBeNull();
    await actWithSyncErrors(async () => {
      retained = false;
      notify();
    });
    expect(screen.queryByTestId('settings-sync-selected-features')).toBeNull();
    await actWithSyncErrors(async () => {
      retained = true;
      notify();
      unlock();
    });
    expect(screen.queryByTestId('settings-sync-selected-features')).toBeNull();
    expect(loadStatus).toHaveBeenCalledTimes(3);
  } finally {
    await view.unmount();
    stateListener.mockRestore();
    AppState.currentState = previous;
  }
});
