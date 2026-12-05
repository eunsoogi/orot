import type { Appointment } from '@orot/domain';
import { checkedUpcomingCalendarAppointment } from '../../agent/visitQuestions/appointmentFreshness';
import { samePreparedVisit } from '../../aiFeatures/integration/visitRoutePreparation';
import type { VisitQuestionRouteOperations } from '../../aiFeatures/integration/visitQuestionsRouteOperations';

/** A valid display appointment can be manual or already underway; neither is a failed read. */
export function isIneligibleOverviewVisit(appointment: Appointment) {
  return (
    checkedUpcomingCalendarAppointment(
      appointment,
      new Date().toISOString(),
      appointment.id,
    ).kind === 'unavailable'
  );
}

export async function exactOverviewAppointment(
  load: VisitQuestionRouteOperations['loadAppointment'],
  expected: Appointment,
) {
  const now = new Date().toISOString();
  if (
    checkedUpcomingCalendarAppointment(expected, now, expected.id).kind !==
    'available'
  )
    return false;
  const actual = await load(now, expected.id);
  return Boolean(actual && samePreparedVisit(actual, expected));
}

export { latestOverviewVisitMessage } from './overviewVisitDisplayReceipt';
