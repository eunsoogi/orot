import {
  AppointmentSchema,
  compareTimestamps,
  TimestampSchema,
} from '@orot/domain';
import type { Appointment } from '@orot/domain';

/** A reviewed list can only replace questions for the same upcoming calendar visit. */
export function isUpcomingConfirmedCalendarAppointment(
  appointment: Appointment,
  now: string,
): boolean {
  return (
    (appointment.status === 'scheduled' ||
      appointment.status === 'rescheduled') &&
    Boolean(appointment.calendarEventIdentifier) &&
    appointment.calendarEventSnapshot !== undefined &&
    compareTimestamps(appointment.effectiveAt, now) >= 0
  );
}

/** Canonical confirmation and exact lower bound for both explicit-ID and next-local-visit reads. */
export function checkedUpcomingCalendarAppointment(
  value: unknown,
  now: string,
  expectedId?: string,
) {
  const parsed = AppointmentSchema.safeParse(value);
  if (!parsed.success) return { kind: 'invalid' } as const;
  const appointment = parsed.data;
  if (
    !TimestampSchema.safeParse(now).success ||
    (expectedId !== undefined && appointment.id !== expectedId) ||
    appointment.provenance.origin !== 'user_reported' ||
    !isUpcomingConfirmedCalendarAppointment(appointment, now)
  )
    return { kind: 'unavailable' } as const;
  return { kind: 'available', appointment } as const;
}

/** Rechecks target appointment freshness through the query port; direct Overview generation may allow eligible edits until save. */
export async function checkRevalidatedVisitAppointment(input: {
  readonly appointmentId: string;
  readonly revision: string;
  readonly allowEligibleEdit?: boolean;
  readonly atSave?: boolean;
  readonly currentTime: () => string;
  readonly queryNext: (now: string) => Promise<{
    readonly status: string;
    readonly appointment: unknown;
  }>;
  readonly fingerprint: (value: Appointment) => string;
}): Promise<boolean> {
  const now = input.currentTime();
  if (!Number.isFinite(Date.parse(now))) return false;
  const result = await input.queryNext(now);
  if (result.status !== 'available' || result.appointment === null)
    return false;
  const checked = checkedUpcomingCalendarAppointment(
    result.appointment,
    input.currentTime(),
    input.appointmentId,
  );
  if (checked.kind !== 'available') return false;
  return input.allowEligibleEdit && !input.atSave
    ? true
    : input.fingerprint(checked.appointment) === input.revision;
}
