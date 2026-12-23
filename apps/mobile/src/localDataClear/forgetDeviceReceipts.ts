import { appointmentReminderPort } from '../appointmentReminders/nativeReminderBridge';
import { forgetDailyReminderIntent } from '../appointmentReminders/dailyReminderIntentStore';
import { forgetDailyReminderPromptReceipt } from '../appointmentReminders/dailyReminderPromptReceipt';
import { forgetDailyReportConversationIntent } from '../aiFeatures/integration/dailyReportConversationIntentStore';
import { nativeReplyNotifications } from '../replyNotifications/nativeReplyNotifications';

/** Removes what the device keeps about deleted records outside the database:
 * the chosen visit reminder with its visit ID, scheduled and shown reply
 * notifications, and the dates of requested daily reports. Reminder settings
 * stay. One failure never keeps the others. */
export async function forgetDeviceReceipts() {
  await Promise.allSettled(
    [
      () => appointmentReminderPort.replace(null),
      () => appointmentReminderPort.writeSelection(null),
      () => nativeReplyNotifications().removeAll(),
      forgetDailyReminderPromptReceipt,
      forgetDailyReminderIntent,
      forgetDailyReportConversationIntent,
    ].map(async forget => forget()),
  );
}
