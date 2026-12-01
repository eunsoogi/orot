import { bindLocalEncounterProtection } from '../../encounterReview/localEncounterProtection';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { AppointmentRepository } from '@orot/storage';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { localEvidenceFingerprint } from '../../agent/visitQuestions/evidence';
import type { OverviewVisitSelection } from '../../routes/overview/overviewVisitSelection';
import { selectNextAppointment } from '../../routes/nextAppointment';
import { prepareConversationVisitTarget } from './conversationVisitTarget';

/** Read the actual selected local appointment, never another ranked visit.
 * Composition must provide the protected, same-primary appointment repository
 * and exact per-turn currentness. This does not authorize provider transfer.
 */
export async function readConversationNextAppointment(input: {
  readonly data: AiFeatureLocalData;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly repository: Pick<AppointmentRepository, 'list'>;
  readonly displayed?: OverviewVisitSelection | null;
  readonly signal: AbortSignal;
  readonly owner: {
    current(): boolean;
    protectedDataAvailable(): Promise<boolean>;
  };
  readonly now?: () => number;
}) {
  const { data, registry, repository, displayed, signal, owner } = input;
  const now = input.now ?? Date.now;
  const current = (candidateSignal: AbortSignal) =>
    !signal.aborted &&
    !candidateSignal.aborted &&
    owner.current() === true &&
    (displayed === undefined || displayed?.current() === true);
  const protectedCurrent = async (candidateSignal: AbortSignal) =>
    current(candidateSignal) &&
    (await owner.protectedDataAvailable()) === true &&
    current(candidateSignal);
  const unavailable = { status: 'unavailable' } as const;

  try {
    if (!(await protectedCurrent(signal))) return unavailable;
    const candidates = await repository.list();
    if (!(await protectedCurrent(signal))) return unavailable;
    const selected = selectNextAppointment(candidates, now());
    if (displayed && (!selected || !displayed.matches(selected)))
      return unavailable;
    if (!selected) return { status: 'no_eligible_appointment' } as const;
    const item = await prepareConversationVisitTarget({
      data,
      registry,
      appointmentId: selected.id,
      signal,
      now,
      async confirmsSelection(expected, readSignal) {
        try {
          if (!(await protectedCurrent(readSignal))) return false;
          const latest = await repository.list();
          if (!(await protectedCurrent(readSignal))) return false;
          const exact = selectNextAppointment(latest, now());
          return (
            exact?.id === expected.id &&
            (!displayed || displayed.matches(exact)) &&
            localEvidenceFingerprint(exact) ===
              localEvidenceFingerprint(expected)
          );
        } catch {
          return false;
        }
      },
    });
    // An ordinary manual/in-progress visit can appear on Home but does not
    // satisfy the existing confirmed Calendar evidence policy. Never skip it
    // and substitute the next Calendar-backed appointment.
    return item && current(signal)
      ? ({ status: 'available', item } as const)
      : unavailable;
  } catch {
    return unavailable;
  }
}

/** Home and Conversation share one cached primary. Do not substitute Calendar
 * or a different database after this feature's protected owner retires. */
export function createProtectedNextAppointmentSource(current: () => boolean) {
  return {
    current,
    openProtection() {
      const native = bindLocalEncounterProtection(
        conversationExecutionNative(),
      );
      if (!native) return;
      // Keep one native witness for the scoped tool owner; unlock cannot revive it.
      return async () => (await native.protectedDataAvailable()) === true;
    },
    async list() {
      if (!current()) throw new Error('Appointment owner retired.');
      const { openLocalAppointmentRepository } =
        await import('../../storage/secureDatabase');
      const appointments = await openLocalAppointmentRepository();
      if (!current()) throw new Error('Appointment owner retired.');
      const rows = await appointments.list();
      if (!current()) throw new Error('Appointment owner retired.');
      return rows;
    },
  };
}
