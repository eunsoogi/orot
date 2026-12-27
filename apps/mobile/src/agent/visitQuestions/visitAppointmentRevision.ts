import type { Appointment } from '@orot/domain';
import { localEvidenceFingerprint } from './localEvidenceFingerprint';

const instant = (value: string | undefined) =>
  value === undefined ? null : Date.parse(value);

/** What a person knows a visit by: its time, its place and its title. Calendar
 * sync writes the same visit again with new record times, so the whole row
 * cannot tell whether the visit changed. */
export function visitAppointmentRevision(appointment: Appointment): string {
  const event = appointment.calendarEventSnapshot;
  return localEvidenceFingerprint({
    id: appointment.id,
    startsAt: instant(appointment.effectiveAt),
    endsAt: instant(appointment.endsAt),
    place: appointment.clinicLabel ?? null,
    title: event?.title ?? null,
    timeZone: event?.timeZoneIdentifier ?? null,
    isAllDay: event?.isAllDay ?? null,
    floatingStartAt: event?.floatingStartAt ?? null,
    floatingEndAt: event?.floatingEndAt ?? null,
  });
}

export const sameVisitAppointment = (left: Appointment, right: Appointment) =>
  visitAppointmentRevision(left) === visitAppointmentRevision(right);
