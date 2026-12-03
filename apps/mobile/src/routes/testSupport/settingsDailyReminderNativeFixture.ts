import type { DailyReminderNativeModule } from '../../dailyReminders/nativeDailyReminder';
import { dailyReminderNative } from '../../dailyReminders/nativeDailyReminder';

jest.mock('../../dailyReminders/nativeDailyReminder', () => ({
  dailyReminderNative: jest.fn(),
}));

export const native = {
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
