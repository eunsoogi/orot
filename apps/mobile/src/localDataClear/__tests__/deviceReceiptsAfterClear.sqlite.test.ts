import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import type { SqlDatabase } from '@orot/storage';
import { getGenericPassword, setGenericPassword } from 'react-native-keychain';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { dailyReportConversationIntentStore } from '../../aiFeatures/integration/dailyReportConversationIntentStore';
import { dailyReminderIntentStore } from '../../appointmentReminders/dailyReminderIntentStore';
import { claimDailyReminderPrompt } from '../../appointmentReminders/dailyReminderPromptReceipt';
import { appointmentReminderPort } from '../../appointmentReminders/nativeReminderBridge';
import { removeAllLocalDataWithMemory } from '../../memory/removeAllLocalDataWithMemory';
import { everythingUnfinished, writeUnfinishedClear } from '../clearMarker';
import { finishLocalDataClear } from '../finishLocalDataClear';
import { withSeededLocalData } from '../testSupport/localDataClearFixture';

const installReminders = mockNativeModulePerTest('AppointmentReminderModule');
const installReplies = mockNativeModulePerTest('ReplyNotificationModule');

const removeFiles = async () => [];

// Each case has its own day: the Keychain substitute outlives a test.
test.each<[string, string, (database: SqlDatabase) => Promise<unknown>]>([
  [
    'at once',
    '2026-12-01',
    () => removeAllLocalDataWithMemory({ removeFiles }),
  ],
  [
    'at the next start',
    '2026-12-02',
    async database => {
      await writeUnfinishedClear(database, everythingUnfinished);
      await finishLocalDataClear(database, removeFiles);
    },
  ],
])(
  '%s a clear cancels notifications and forgets visit ID and report dates',
  (_, day, clear) =>
    withSeededLocalData(async ({ database }) => {
      const deliveredAt = `${day}T00:00:00.000Z`;
      const visit = { appointmentId: 'synthetic-visit', leadMinutes: 60 };
      const device = {
        scheduled: visit as unknown,
        selection: visit as unknown,
        replies: ['synthetic-reply'],
      };
      const saveDaily = jest.fn();
      installReminders({
        readSelection: async () => device.selection,
        writeSelection: async (value: unknown) => {
          device.selection = value;
        },
        replace: async (value: unknown) => {
          device.scheduled = value;
        },
        saveDaily,
      });
      installReplies({
        removeAll: async () => {
          device.replies = [];
        },
      });
      await dailyReportConversationIntentStore.activate({
        kind: 'daily-report',
        entryKey: 'daily-conversation:synthetic',
        request: {
          localDate: day,
          timeZone: 'Asia/Seoul',
          requestedAt: deliveredAt,
        },
      });
      await dailyReminderIntentStore.write({
        active: true,
        entry: {
          kind: 'daily_report',
          entryKey: 'daily-reminder:1',
          deliveredAt,
          observedTimeZone: 'Asia/Seoul',
          dateInObservedTimeZone: day,
          deliveryTimeZone: 'unknown',
        },
      });
      const claim = () => claimDailyReminderPrompt(deliveredAt, day);
      expect(await claim()).toBe(true);
      expect(await claim()).toBe(false);
      const signIn = { service: 'synthetic-sign-in' };
      await setGenericPassword('synthetic', 'kept', signIn);

      await clear(database);

      expect(device.scheduled).toBeNull();
      expect(await appointmentReminderPort.readSelection()).toBeNull();
      expect(device.replies).toEqual([]);
      expect(await dailyReportConversationIntentStore.read()).toBeNull();
      expect(await dailyReminderIntentStore.read()).toBeNull();
      // Both receipts are gone, so the same date can be asked for again.
      expect(await claim()).toBe(true);
      // The daily reminder is a setting, and a sign-in is not the app's data.
      expect(saveDaily).not.toHaveBeenCalled();
      expect(await getGenericPassword(signIn)).toMatchObject({
        password: 'kept',
      });
    }),
);
