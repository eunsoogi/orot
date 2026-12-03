import { AppState, Linking, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { DailyReminderNativeModule } from '../../dailyReminders/nativeDailyReminder';
import { dailyReminderNative } from '../../dailyReminders/nativeDailyReminder';
import { appColors } from '../../layout/appColors';
import { t } from '../../i18n';
import { SettingsDailyReminderSection } from '../SettingsDailyReminderSection';

jest.mock('../../dailyReminders/nativeDailyReminder', () => ({
  dailyReminderNative: jest.fn(),
}));

jest.mock('@react-native-community/datetimepicker', () => {
  const React = jest.requireActual('react');
  const { Pressable, Text } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: ({
      onChange,
      value,
    }: {
      onChange: (event: { type: string }, value?: Date) => void;
      value: Date;
    }) =>
      React.createElement(
        Pressable,
        {
          onPress: () => {
            const selected = new Date(value);
            selected.setHours(20, 15, 0, 0);
            onChange({ type: 'set' }, selected);
          },
          testID: 'mock-daily-reminder-time-change',
        },
        React.createElement(Text, null, 'Choose time'),
      ),
  };
});

const native = {
  read: jest.fn(),
  reconcile: jest.fn(),
  save: jest.fn(),
};
const dailyReminderNativeMock = jest.mocked(dailyReminderNative);

beforeEach(() => {
  jest.clearAllMocks();
  native.read.mockResolvedValue(null);
  native.reconcile.mockResolvedValue({
    status: 'disabled',
    requestIdentifiers: [],
  });
  native.save.mockImplementation(async preference =>
    preference.enabled
      ? {
          status: 'scheduled',
          authorization: 'authorized',
          requestIdentifiers: ['com.orot.daily-report'],
        }
      : { status: 'disabled', requestIdentifiers: [] },
  );
  dailyReminderNativeMock.mockReturnValue(
    native as unknown as DailyReminderNativeModule,
  );
});

test('shows a saved local time and current denied permission state after reopening Settings', async () => {
  native.read.mockResolvedValue({ enabled: true, hour: 9, minute: 5 });
  native.reconcile.mockResolvedValue({
    status: 'denied',
    authorization: 'denied',
    requestIdentifiers: [],
  });
  const openSettings = jest
    .spyOn(Linking, 'openSettings')
    .mockResolvedValue(undefined);
  try {
    await render(<SettingsDailyReminderSection />);

    expect(
      await screen.findByText(t('settings.dailyReminder.denied')),
    ).toBeTruthy();
    expect(screen.getByText('09:05')).toBeTruthy();
    expect(
      screen.getByTestId('settings-daily-reminder-switch').props
        .accessibilityState.checked,
    ).toBe(true);
    expect(
      screen.getByTestId('settings-daily-reminder-switch-visual', {
        includeHiddenElements: true,
      }).props.value,
    ).toBe(true);
    expect(
      screen.queryByText(
        t('settings.dailyReminder.scheduled', { time: '09:05' }),
      ),
    ).toBeNull();
    await fireEvent.press(
      screen.getByTestId('settings-daily-reminder-recovery'),
    );
    expect(openSettings).toHaveBeenCalledTimes(1);
  } finally {
    openSettings.mockRestore();
  }
});

test('keeps settled Settings without rereading the reminder and detects revoked access on return', async () => {
  native.read.mockResolvedValue({ enabled: true, hour: 9, minute: 5 });
  native.reconcile.mockResolvedValue({
    status: 'scheduled',
    authorization: 'authorized',
    requestIdentifiers: ['com.orot.daily-report'],
  });
  const appState = jest.spyOn(AppState, 'addEventListener');
  try {
    await render(<SettingsDailyReminderSection />);
    expect(
      await screen.findByText(
        t('settings.dailyReminder.scheduled', { time: '09:05' }),
      ),
    ).toBeTruthy();

    const onChange = appState.mock.calls[0]?.[1];
    expect(onChange).toBeDefined();
    const scheduled = screen.getByText(
      t('settings.dailyReminder.scheduled', { time: '09:05' }),
    );
    const visibleTime = screen.getByText('09:05');
    const returnToSettings = async () =>
      act(async () => {
        onChange?.('background');
        onChange?.('active');
      });

    await returnToSettings();
    expect(native.read).toHaveBeenCalledTimes(1);
    expect(screen.getByText('09:05')).toBe(visibleTime);
    expect(
      screen.getByText(
        t('settings.dailyReminder.scheduled', { time: '09:05' }),
      ),
    ).toBe(scheduled);

    native.reconcile.mockResolvedValue({
      status: 'denied',
      authorization: 'denied',
      requestIdentifiers: [],
    });
    await returnToSettings();
    expect(
      await screen.findByText(t('settings.dailyReminder.denied')),
    ).toBeTruthy();
    expect(screen.getByText('09:05')).toBe(visibleTime);
    expect(native.read).toHaveBeenCalledTimes(1);
    expect(native.save).not.toHaveBeenCalled();
  } finally {
    appState.mockRestore();
  }
});

test.each(['read', 'reconcile'] as const)(
  'retries an initial %s failure on foreground return and leaves settled disabled reminders alone',
  async failedMethod => {
    native[failedMethod].mockRejectedValueOnce(new Error('locked'));
    const appState = jest.spyOn(AppState, 'addEventListener');
    try {
      await render(<SettingsDailyReminderSection />);
      expect(native.read).toHaveBeenCalledTimes(1);
      expect(native.reconcile).toHaveBeenCalledTimes(1);
      const onChange = appState.mock.calls[0]?.[1];

      await act(async () => {
        onChange?.('background');
        onChange?.('active');
      });
      expect(native.read).toHaveBeenCalledTimes(2);
      expect(native.reconcile).toHaveBeenCalledTimes(2);

      await act(async () => {
        onChange?.('background');
        onChange?.('active');
      });
      expect(native.read).toHaveBeenCalledTimes(2);
      expect(native.reconcile).toHaveBeenCalledTimes(2);
    } finally {
      appState.mockRestore();
    }
  },
);

test.each(['read', 'reconcile'] as const)(
  'retries a pending initial %s once if it rejects after a foreground return',
  async failedMethod => {
    let rejectInitial!: (error: Error) => void;
    native[failedMethod].mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectInitial = reject;
      }),
    );
    const appState = jest.spyOn(AppState, 'addEventListener');
    try {
      await render(<SettingsDailyReminderSection />);
      const onChange = appState.mock.calls[0]?.[1];
      const returnToForeground = () => {
        onChange?.('background');
        onChange?.('active');
      };
      await act(async () => returnToForeground());
      expect(native.read).toHaveBeenCalledTimes(1);
      expect(native.reconcile).toHaveBeenCalledTimes(1);

      await act(async () => rejectInitial(new Error('locked')));
      expect(native.read).toHaveBeenCalledTimes(2);
      expect(native.reconcile).toHaveBeenCalledTimes(2);

      await act(async () => returnToForeground());
      expect(native.read).toHaveBeenCalledTimes(2);
      expect(native.reconcile).toHaveBeenCalledTimes(2);
    } finally {
      appState.mockRestore();
    }
  },
);

test('keeps a scheduling failure visible and allows an explicit retry', async () => {
  native.read.mockResolvedValue({ enabled: true, hour: 8, minute: 0 });
  native.reconcile.mockResolvedValue({
    status: 'scheduled',
    authorization: 'authorized',
    requestIdentifiers: ['com.orot.daily-report'],
  });
  native.save
    .mockResolvedValueOnce({ status: 'error', requestIdentifiers: [] })
    .mockResolvedValueOnce({
      status: 'scheduled',
      authorization: 'authorized',
      requestIdentifiers: ['com.orot.daily-report'],
    });
  await render(<SettingsDailyReminderSection />);
  await fireEvent.press(
    await screen.findByTestId('settings-daily-reminder-time'),
  );
  await fireEvent.press(screen.getByTestId('mock-daily-reminder-time-change'));
  await fireEvent.press(
    screen.getByTestId('settings-daily-reminder-save-time'),
  );

  expect(
    await screen.findByText(t('settings.dailyReminder.scheduleError')),
  ).toBeTruthy();
  expect(
    screen.queryByText(
      t('settings.dailyReminder.scheduled', { time: '20:15' }),
    ),
  ).toBeNull();
  await fireEvent.press(screen.getByTestId('settings-daily-reminder-recovery'));
  expect(
    await screen.findByText(
      t('settings.dailyReminder.scheduled', { time: '20:15' }),
    ),
  ).toBeTruthy();
  expect(native.save).toHaveBeenCalledTimes(2);
});

test('uses accessible controls and keeps reminder card spacing', async () => {
  await render(<SettingsDailyReminderSection />);
  const toggle = await screen.findByTestId('settings-daily-reminder-switch');
  const visualSwitch = screen.getByTestId(
    'settings-daily-reminder-switch-visual',
    { includeHiddenElements: true },
  );
  const card = StyleSheet.flatten(
    screen.getByTestId('settings-daily-reminder-card').props.style,
  );
  const info = screen.getByTestId('settings-daily-reminder-info');
  const toggleRow = StyleSheet.flatten(
    screen.getByTestId('settings-daily-reminder-toggle-row').props.style,
  );
  const labelTarget = StyleSheet.flatten(
    screen.getByTestId('settings-daily-reminder-toggle-label-target').props
      .style,
  );

  expect(toggle.props.accessibilityRole).toBe('switch');
  expect(toggle.props.accessibilityLabel).toBe(
    t('settings.dailyReminder.enabled'),
  );
  expect(toggle.props.accessibilityState).toMatchObject({
    checked: false,
    disabled: false,
  });
  expect(visualSwitch.props.accessible).toBe(false);
  expect(visualSwitch.props.pointerEvents).toBe('none');
  expect(visualSwitch.props.value).toBe(false);
  expect(info.props.accessibilityRole).toBe('button');
  expect(
    screen.queryByText(t('settings.dailyReminder.description')),
  ).toBeNull();
  expect(toggleRow).toMatchObject({
    alignItems: 'center',
    minHeight: 60,
    paddingHorizontal: 16,
  });
  expect(labelTarget).toMatchObject({ flex: 1, minHeight: 44 });
  expect(
    screen.queryByTestId('settings-daily-reminder-status-content'),
  ).toBeNull();
  expect(card?.backgroundColor).toBe(appColors.surface);
});
