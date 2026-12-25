import {
  createAppointmentRepository,
  createRecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { appointmentReminderPort as reminders } from '../appointmentReminders/nativeReminderBridge';
import { AppointmentReminderCoordinator } from '../appointmentReminders/reminderCoordinator';
import { nativeReplyNotifications } from '../replyNotifications/nativeReplyNotifications';
import type { ClearedNotice } from './clearMarker';
import { noteClearedNotices } from './clearedNoticeTaps';

/** The app has one visit reminder. When the person has meanwhile chosen one
 * for a new visit, scheduling that one again also replaces the old request. */
async function cancelVisit(database: SqlDatabase | undefined) {
  if (database) {
    const chosen = await reminders.readSelection();
    const visits = chosen
      ? await createAppointmentRepository(
          createRecordRepository(database),
          database,
        ).list()
      : [];
    if (visits.some(({ id }) => id === chosen?.appointmentId))
      return new AppointmentReminderCoordinator(
        async () => visits,
        reminders,
      ).reconcile();
  }
  const cancelled = await Promise.allSettled([
    reminders.replace(null),
    // The choice names the deleted visit.
    reminders.writeSelection(null),
  ]);
  for (const result of cancelled)
    if (result.status === 'rejected') throw result.reason;
}

const cancel: Record<
  ClearedNotice,
  (database: SqlDatabase | undefined) => Promise<void>
> = {
  visit: cancelVisit,
  reply: async () => nativeReplyNotifications().removeAll(),
};

/**
 * Cancels the notifications of deleted visits and conversations and returns
 * the kinds that are still owed. Never rejects.
 *
 * `database` is passed at a later start, when newer visits may be saved.
 */
export async function cancelClearedNotices(
  notices: readonly ClearedNotice[],
  database?: SqlDatabase,
): Promise<readonly ClearedNotice[]> {
  noteClearedNotices();
  const results = await Promise.allSettled(
    notices.map(notice => cancel[notice](database)),
  );
  return notices.filter((_, at) => results[at]?.status === 'rejected');
}
