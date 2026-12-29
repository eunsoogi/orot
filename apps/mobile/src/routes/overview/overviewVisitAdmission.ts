import type { Appointment } from '@orot/domain';
import { checkedUpcomingCalendarAppointment } from '../../agent/visitQuestions/appointmentFreshness';
import { sameVisitAppointment } from '../../agent/visitQuestions/visitAppointmentRevision';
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

/** The visit of an action. A new generation reads all of the appointment, so by
 * default nothing in it may differ; a save needs only the same visit. */
export type ExpectedVisit = [
  expected: Appointment,
  same?: typeof sameVisitAppointment,
];

export const isExpectedVisit = (
  actual: Appointment | null | undefined,
  ...[expected, same = samePreparedVisit]: ExpectedVisit
) => Boolean(actual && same(actual, expected));

export async function exactOverviewAppointment(
  load: VisitQuestionRouteOperations['loadAppointment'],
  ...visit: ExpectedVisit
) {
  const [expected] = visit;
  const now = new Date().toISOString();
  if (
    checkedUpcomingCalendarAppointment(expected, now, expected.id).kind !==
    'available'
  )
    return false;
  return isExpectedVisit(await load(now, expected.id), ...visit);
}

export { sameVisitAppointment };
export { latestOverviewVisitMessage } from './overviewVisitDisplayReceipt';
