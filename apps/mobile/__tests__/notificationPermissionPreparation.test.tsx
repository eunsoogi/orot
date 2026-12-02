import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { NativeModules } from 'react-native';
import { NotificationPermissionPreparation } from '../e2e/notificationPermissionPreparationEntry';

const manager = NativeModules.SettingsManager;
const control = NativeModules.OrotTestControl;
const reminder = NativeModules.AppointmentReminderModule;

afterEach(() => {
  NativeModules.SettingsManager = manager;
  NativeModules.OrotTestControl = control;
  NativeModules.AppointmentReminderModule = reminder;
});

test('explicit preparation requests permission only after the user action and never schedules', async () => {
  const authorize = jest.fn(async () => 'authorized');
  const replace = jest.fn();
  NativeModules.SettingsManager = {
    settings: {
      OROT_TEST_SCENARIO: 'notification-permission-preparation',
      OROT_NOTIFICATION_PERMISSION_PREP: 'synthetic',
    },
  };
  NativeModules.OrotTestControl = {};
  NativeModules.AppointmentReminderModule = {
    authorizationStatus: jest.fn(async () => 'notDetermined'),
    requestAuthorization: authorize,
    replace,
  };
  await render(<NotificationPermissionPreparation />);
  await waitFor(() => expect(screen.getByText('notDetermined')).toBeTruthy());
  expect(authorize).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('notification-permission-request'));
  await waitFor(() => expect(screen.getByText('authorized')).toBeTruthy());
  expect(authorize).toHaveBeenCalledTimes(1);
  expect(replace).not.toHaveBeenCalled();
});

test('missing test admission never calls the native permission service', async () => {
  const authorizationStatus = jest.fn();
  NativeModules.SettingsManager = { settings: {} };
  NativeModules.OrotTestControl = {};
  NativeModules.AppointmentReminderModule = { authorizationStatus };
  await render(<NotificationPermissionPreparation />);
  await waitFor(() => expect(screen.getByText('unavailable')).toBeTruthy());
  expect(authorizationStatus).not.toHaveBeenCalled();
  expect(
    screen.getByTestId('notification-permission-request').props
      .accessibilityState.disabled,
  ).toBe(true);
});

test('a synchronous native status failure leaves the permission request disabled', async () => {
  NativeModules.SettingsManager = {
    settings: {
      OROT_TEST_SCENARIO: 'notification-permission-preparation',
      OROT_NOTIFICATION_PERMISSION_PREP: 'synthetic',
    },
  };
  NativeModules.OrotTestControl = {};
  NativeModules.AppointmentReminderModule = {
    authorizationStatus() {
      throw new Error('Native permission bridge unavailable');
    },
    requestAuthorization: jest.fn(),
  };

  // A bridge failure must terminate the initial probe without enabling an OS request.
  await render(<NotificationPermissionPreparation />);
  await waitFor(() => expect(screen.getByText('error')).toBeTruthy());
  expect(
    screen.getByTestId('notification-permission-request').props
      .accessibilityState.disabled,
  ).toBe(true);
  expect(
    NativeModules.AppointmentReminderModule.requestAuthorization,
  ).not.toHaveBeenCalled();
});
