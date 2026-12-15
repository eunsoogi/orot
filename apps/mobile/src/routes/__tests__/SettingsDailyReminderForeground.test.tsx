import { native } from '../testSupport/settingsDailyReminderNativeFixture';
import { AppState } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { SettingsDailyReminderSection } from '../SettingsDailyReminderSection';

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

    native.reconcile.mockRejectedValueOnce(new Error('locked'));
    await returnToSettings();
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
