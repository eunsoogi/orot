import type { Appointment } from '@orot/domain';
import { checkedUpcomingCalendarAppointment } from '../../agent/visitQuestions/appointmentFreshness';
import { samePreparedVisit } from '../../aiFeatures/integration/visitRoutePreparation';
import type { VisitQuestionRouteOperations } from '../../aiFeatures/integration/visitQuestionsRouteOperations';
import type { DisplayMessage } from '../../ragConversation/conversationDisplayMessage';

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

export async function admitOverviewVisit(input: {
  readonly current: () => boolean;
  readonly confirm: () => Promise<boolean>;
  readonly appointment: () => Promise<boolean>;
  readonly message: () => DisplayMessage | undefined;
  readonly receipt?: string;
  readonly signal: AbortSignal;
}): Promise<'current' | 'retired' | 'denied' | 'source-unavailable'> {
  if (!(await input.confirm()) || !input.current()) return 'retired';
  if (!(await input.appointment())) return 'denied';
  const message = input.message();
  const visit = message?.visitQuestions;
  if (input.receipt && (!visit || message?.retainedTurnId !== input.receipt))
    return 'retired';
  if (visit) {
    const references = new Set(
      visit.review.items.flatMap(item => item.question.citations),
    );
    for (const reference of references) {
      if (!input.current()) return 'retired';
      if (!(await visit.validateSource(reference, input.signal)))
        return 'source-unavailable';
    }
  }
  if (
    !(await input.confirm()) ||
    !input.current() ||
    input.message()?.retainedTurnId !== input.receipt
  )
    return 'retired';
  return 'current';
}

export { latestOverviewVisitMessage } from './overviewVisitDisplayReceipt';

export function sameAdmittedOverviewVisit(
  appointment: Appointment | null | undefined,
  expected: Appointment,
) {
  return (
    !!appointment &&
    samePreparedVisit(appointment, expected) &&
    !isIneligibleOverviewVisit(expected)
  );
}
