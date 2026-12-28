import {
  createAppointmentRepository,
  createRecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { appointmentReminderPort as nativeReminders } from '../appointmentReminders/nativeReminderBridge';
import {
  AppointmentReminderCoordinator,
  type AppointmentReminderPort,
} from '../appointmentReminders/reminderCoordinator';
import { nativeReplyNotifications } from '../replyNotifications/nativeReplyNotifications';
import type { ClearedNotice } from './clearMarker';
import { noteClearedNotices } from './clearedNoticeTaps';

// Native cancellation is normally immediate. Give each owed kind five
// seconds to settle before allowing startup; keep timed-out work owed.
const noticeSettlementMs = 5_000;

function boundedCancellation(operation: (check: () => void) => Promise<void>) {
  const timeout = new Error('Notification cleanup did not settle.');
  let retired = false;
  let timer: ReturnType<typeof setTimeout>;
  const check = () => {
    if (retired) throw timeout;
  };
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      retired = true;
      reject(timeout);
    }, noticeSettlementMs);
  });
  return Promise.race([deadline, operation(check)]).finally(() => {
    clearTimeout(timer);
  });
}

/** The clear's reconciliation may no longer change a reminder after its
 * deadline. A native call already dispatched retains its existing native
 * serialization; no delayed JS continuation can enqueue another change. */
function scopedReminders(check: () => void): AppointmentReminderPort {
  function guarded<Args extends unknown[], Result>(
    operation: (...args: Args) => Promise<Result>,
  ) {
    return async (...args: Args) => {
      check();
      const result = await operation(...args);
      check();
      return result;
    };
  }
  return {
    readSelection: guarded(nativeReminders.readSelection),
    writeSelection: guarded(nativeReminders.writeSelection),
    replace: guarded(nativeReminders.replace),
    authorizationStatus: guarded(nativeReminders.authorizationStatus),
    requestAuthorization: guarded(nativeReminders.requestAuthorization),
  };
}

/** The app has one visit reminder. When the person has meanwhile chosen one
 * for a new visit, scheduling that one again also replaces the old request. */
async function cancelVisit(
  database: SqlDatabase | undefined,
  check: () => void,
) {
  const reminders = scopedReminders(check);
  if (database) {
    const chosen = await reminders.readSelection();
    const visits = chosen
      ? await createAppointmentRepository(
          createRecordRepository(database),
          database,
        ).list()
      : [];
    check();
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
  (database: SqlDatabase | undefined, check: () => void) => Promise<void>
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
    notices.map(notice =>
      boundedCancellation(check => cancel[notice](database, check)),
    ),
  );
  return notices.filter((_, at) => results[at]?.status === 'rejected');
}
