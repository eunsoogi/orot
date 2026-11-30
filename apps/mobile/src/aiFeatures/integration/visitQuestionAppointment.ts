import { checkedUpcomingCalendarAppointment } from '../../agent/visitQuestions/appointmentFreshness';
import type { Appointment } from '@orot/domain';

/** A named target is revalidated by identity and never replaced by another upcoming visit. */
export async function loadVisitQuestionAppointment(
  now: string,
  appointmentId?: string,
): Promise<Appointment | null> {
  if (appointmentId !== undefined) {
    if (!appointmentId.trim()) return null;
    // Exact-ID checks need only the canonical row, not the broader agent query facade.
    const { openLocalStorage } =
      require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
    const records = await openLocalStorage();
    const checked = checkedUpcomingCalendarAppointment(
      await records.get('appointment', appointmentId),
      now,
      appointmentId,
    );
    return checked.kind === 'available' ? checked.appointment : null;
  }
  const { openLocalRecordQueryService } =
    require('../../agent/localRecordQuery') as typeof import('../../agent/localRecordQuery');
  const service = await openLocalRecordQueryService();
  const result = await service.queryNextConfirmedCalendarAppointment(now);
  if (
    result.status === 'no_confirmed_upcoming_calendar_appointment' ||
    !result.appointment
  )
    return null;
  const checked = checkedUpcomingCalendarAppointment(
    result.appointment,
    now,
    appointmentId,
  );
  if (checked.kind === 'invalid')
    throw new Error('The next appointment is invalid.');
  return checked.kind === 'available' ? checked.appointment : null;
}
