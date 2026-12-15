import '../testSupport/activeSettingsSyncProtection';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { emptyCalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import { deferred } from '../../calendar/testSupport/calendarAutoSyncFixtures';
import { SettingsSyncStatusRoute } from '../SettingsSyncStatusRoute';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));

test('the explicit Sync serializes permission sheets but not health and calendar imports', async () => {
  const originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  const health = deferred<{ status: 'retryable'; attemptedFeatures: [] }>();
  let release!: () => void;
  const requestSync = jest.fn(
    ({ onAuthorizationSettled }: { onAuthorizationSettled: () => void }) => {
      release = onAuthorizationSettled;
      return health.promise;
    },
  );
  const requestAccess = jest.fn(async () => 'fullAccess' as const);
  const saveSelection = jest.fn(async () => ({ status: 'skipped' as const }));
  try {
    await render(
      <SettingsSyncStatusRoute
        embedded
        calendarSync={{
          ...emptyCalendarAutoSyncState,
          access: 'notDetermined',
          loading: false,
          requestAccess,
          refresh: jest.fn(async () => undefined),
        }}
        loadSelection={async () => []}
        loadStatus={async () => null}
        requestSync={requestSync}
        saveSelection={saveSelection}
      />,
    );
    const sleep = screen.getByTestId('health-data-feature-sleep');
    await fireEvent.press(sleep);
    expect(sleep).toBeChecked();
    expect(requestSync).not.toHaveBeenCalled();
    expect(requestAccess).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('settings-sync-retry'));
    expect(requestSync).toHaveBeenCalledTimes(1);
    expect(requestAccess).not.toHaveBeenCalled();
    await act(() => release());
    expect(requestAccess).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('settings-sync-retry'));
    expect(requestSync).toHaveBeenCalledTimes(1);
    await act(() =>
      health.resolve({ status: 'retryable', attemptedFeatures: [] }),
    );
    expect(requestAccess).toHaveBeenCalledTimes(1);
    expect(saveSelection).toHaveBeenCalledTimes(1);
  } finally {
    AppState.currentState = originalPhase;
  }
});

test('an admitted checkbox waiting for storage cannot commit through a foreground interruption', async () => {
  const oldPhase = AppState.currentState;
  AppState.currentState = 'active';
  const phases: ((value: AppStateStatus) => void)[] = [];
  const listen = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_, listener) => {
      phases.push(listener);
      return { remove: jest.fn() };
    });
  const gate = deferred<void>();
  const durable = jest.fn();
  const saveSelection = jest.fn(
    async (_: unknown, committed: () => void, canStart: () => boolean) => {
      await gate.promise;
      if (!canStart()) return { status: 'selection_save_failed' as const };
      durable();
      committed();
      return { status: 'skipped' as const };
    },
  );
  try {
    await render(
      <SettingsSyncStatusRoute
        embedded
        calendarSync={{
          ...emptyCalendarAutoSyncState,
          requestAccess: jest.fn(async () => null),
          refresh: jest.fn(async () => undefined),
        }}
        loadSelection={async () => []}
        loadStatus={async () => null}
        saveSelection={saveSelection}
      />,
    );
    const sleep = screen.getByTestId('health-data-feature-sleep');
    await fireEvent.press(sleep);
    expect(saveSelection).toHaveBeenCalledTimes(1);
    for (const value of ['background', 'active'] as const)
      await act(() => {
        AppState.currentState = value;
        phases.forEach(listener => listener(value));
      });
    await act(() => gate.resolve());
    expect(durable).not.toHaveBeenCalled();
    expect(sleep).not.toBeChecked();
    await fireEvent.press(sleep);
    expect(durable).toHaveBeenCalledTimes(1);
    expect(sleep).toBeChecked();
  } finally {
    listen.mockRestore();
    AppState.currentState = oldPhase;
  }
});
