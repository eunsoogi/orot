import '../testSupport/activeSettingsSyncProtection';
import { AppState } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { emptyCalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import type { HealthKitAutoSyncFeature } from '../../healthkit/autoSyncCheckpoint';
import { useNavigationLeaveStateRegistration } from '../../navigation';
import { SettingsSyncStatusRoute } from '../SettingsSyncStatusRoute';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));

const calendarSync = {
  ...emptyCalendarAutoSyncState,
  access: 'denied' as const,
  requestAccess: jest.fn(async () => 'denied' as const),
  refresh: jest.fn(async () => undefined),
};
const loadStatus = async () => null;
const selection = (feature: HealthKitAutoSyncFeature) =>
  screen.getByTestId(`health-data-feature-${feature}`);

beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = 'unknown';
});
test('keeps outcome independent and gates Back only until the explicit checkbox write commits', async () => {
  let durable: readonly HealthKitAutoSyncFeature[] = ['sleep'];
  const loadSelection = async () => durable;
  let commit!: () => void;
  let finish!: () => void;
  const saveSelection = jest.fn(
    (features: readonly HealthKitAutoSyncFeature[], onCommitted: () => void) =>
      new Promise<{ status: 'skipped' }>(resolve => {
        commit = () => {
          durable = features;
          onCommitted();
        };
        finish = () => resolve({ status: 'skipped' });
      }),
  );
  const page = () => (
    <SettingsSyncStatusRoute
      embedded
      calendarSync={calendarSync}
      loadSelection={loadSelection}
      loadStatus={loadStatus}
      saveSelection={saveSelection}
    />
  );
  const view = await render(page());
  expect(selection('sleep')).toBeChecked();
  expect(screen.getByTestId('settings-sync-category-sleep-status')).toHaveProp(
    'accessibilityLabel',
    '수면, 대기',
  );
  expect(screen.queryByTestId('health-data-save')).toBeNull();
  expect(screen.queryByTestId('health-data-feature-calendar')).toBeNull();
  expect(saveSelection).not.toHaveBeenCalled();
  await fireEvent.press(selection('sleep'));
  await fireEvent.press(selection('steps'));
  expect(saveSelection).toHaveBeenCalledTimes(1);
  expect(saveSelection).toHaveBeenCalledWith(
    [],
    expect.any(Function),
    expect.any(Function),
  );
  expect(selection('sleep')).toBeChecked();
  expect(selection('steps')).toBeDisabled();
  expect(useNavigationLeaveStateRegistration).toHaveBeenLastCalledWith(
    expect.objectContaining({ canLeave: false }),
  );
  await act(() => commit());
  expect(selection('sleep')).not.toBeChecked();
  expect(useNavigationLeaveStateRegistration).toHaveBeenLastCalledWith(
    expect.objectContaining({ canLeave: true, hasUnsavedChanges: false }),
  );
  await view.unmount();
  await act(() => finish());
  await render(page());
  expect(selection('sleep')).not.toBeChecked();
  expect(saveSelection).toHaveBeenCalledTimes(1);
});

test('restores the saved selection on read retry and preserves it on write failure', async () => {
  const loadSelection = jest
    .fn()
    .mockRejectedValueOnce(new Error('Encrypted settings unavailable'))
    .mockResolvedValueOnce(['sleep']);
  const saveSelection = jest.fn(async () => ({
    status: 'selection_save_failed' as const,
  }));
  await render(
    <SettingsSyncStatusRoute
      embedded
      calendarSync={calendarSync}
      loadSelection={loadSelection}
      loadStatus={loadStatus}
      saveSelection={saveSelection}
    />,
  );
  expect(selection('sleep')).toBeDisabled();
  await fireEvent.press(selection('sleep'));
  expect(saveSelection).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('settings-sync-retry'));
  await waitFor(() => expect(selection('sleep')).toBeEnabled());
  expect(selection('sleep')).toBeChecked();
  await fireEvent.press(selection('sleep'));
  expect(
    await screen.findByTestId('health-data-selection-error'),
  ).toHaveTextContent(/선택한 자동 동기화 설정을 저장하지 못했어요/u);
  expect(selection('sleep')).toBeChecked();
  expect(selection('sleep')).toBeEnabled();
  expect(loadSelection).toHaveBeenCalledTimes(2);
});
