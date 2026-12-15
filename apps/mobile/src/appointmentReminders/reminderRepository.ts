import type { AppointmentRepository } from '@orot/storage';
import { wrapAppointmentMutations } from '../appointments/wrapAppointmentMutations';
import type { AppointmentReminderCoordinator } from './reminderCoordinator';

/**
 * Reconcile only after a durable local mutation. Notification failure is exposed
 * by the coordinator, and must not misreport an already-committed visit as lost.
 * This wrapper never writes to EventKit or requests Calendar authorization.
 */
export function withAppointmentReminders(
  repository: AppointmentRepository,
  reminders: Pick<AppointmentReminderCoordinator, 'reconcile'>,
): AppointmentRepository {
  return wrapAppointmentMutations(repository, async () => {
    try {
      await reminders.reconcile();
    } catch {
      // The reminder status remains an error until a later reconciliation succeeds.
    }
  });
}
