import { forgetDailyReminderIntent } from '../appointmentReminders/dailyReminderIntentStore';
import { forgetDailyReminderPromptReceipt } from '../appointmentReminders/dailyReminderPromptReceipt';
import { forgetDailyReportConversationIntent } from '../aiFeatures/integration/dailyReportConversationIntentStore';

/** Removes the dates of requested daily reports, which the device keeps outside
 * the database. Reminder settings stay. One failure never keeps the others. */
export async function forgetDeviceReceipts() {
  await Promise.allSettled(
    [
      forgetDailyReminderPromptReceipt,
      forgetDailyReminderIntent,
      forgetDailyReportConversationIntent,
    ].map(async forget => forget()),
  );
}
