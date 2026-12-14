import type { AppointmentRepository } from '@orot/storage';
import { appointmentMutationRepository } from './appointmentMutationRepository';

const listeners = new Set<() => void>();
const observed = new WeakSet<AppointmentRepository>();

/** Presentation invalidation only; the event neither authorizes a read nor modifies reminders. */
export function subscribeAppointmentChanges(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Wrap both stock and injected app repositories, once, so edits from
 * a separate route or a calendar import cannot leave a retained target stale. */
export function withAppointmentChangeEvents(
  repository: AppointmentRepository,
): AppointmentRepository {
  if (observed.has(repository)) return repository;
  async function committed<T>(mutation: () => Promise<T>): Promise<T> {
    const result = await mutation();
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // Presentation failure cannot turn a committed appointment into a failed mutation.
      }
    }
    return result;
  }
  const wrapper = appointmentMutationRepository(repository, committed);
  observed.add(wrapper);
  return wrapper;
}
