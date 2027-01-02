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

export function isAvailableUpcomingAppointment(
  value: unknown,
  now: string,
  expectedId: string,
): boolean {
  return (
    checkedUpcomingCalendarAppointment(value, now, expectedId).kind ===
    'available'
  );
}

/** Rechecks target appointment freshness for generation (same eligible ID) or save (exact revision). */
export async function checkRevalidatedVisitAppointment(input: {
  readonly appointmentId: string;
  readonly revision: string;
  readonly atSave?: boolean;
  readonly currentTime: () => string;
  readonly getAppointment: (id: string) => Promise<unknown>;
  readonly queryNext: (now: string) => Promise<{
    readonly status: string;
    readonly appointment: unknown;
  }>;
  readonly fingerprint: (value: Appointment) => string;
}): Promise<boolean> {
  const now = input.currentTime();
  if (!Number.isFinite(Date.parse(now))) return false;
  if (!input.atSave) {
    return isAvailableUpcomingAppointment(
      await input.getAppointment(input.appointmentId),
      input.currentTime(),
      input.appointmentId,
    );
  }
  const result = await input.queryNext(now);
  if (result.status !== 'available' || result.appointment === null)
    return false;
  const checked = checkedUpcomingCalendarAppointment(
    result.appointment,
    input.currentTime(),
    input.appointmentId,
  );
  return (
    checked.kind === 'available' &&
    input.fingerprint(checked.appointment) === input.revision
  );
}
