import type { AppointmentRepository } from '@orot/storage';
import { wrapAppointmentMutations } from './wrapAppointmentMutations';

const listeners = new Set<(repository: AppointmentRepository) => void>();
const observed = new WeakSet<AppointmentRepository>();

/** Presentation invalidation only; the event neither authorizes a read nor modifies reminders. */
export function subscribeAppointmentChanges(
  listener: (repository: AppointmentRepository) => void,
) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** For a change that did not go through a repository. */
export function publishAppointmentChange(repository: AppointmentRepository) {
  for (const listener of [...listeners]) {
    try {
      listener(repository);
    } catch {
      // Presentation failure cannot turn a committed appointment into a failed mutation.
    }
  }
}

/** Wrap both stock and injected app repositories, once, so edits from
 * a separate route or a calendar import cannot leave a retained target stale. */
export function withAppointmentChangeEvents(
  repository: AppointmentRepository,
): AppointmentRepository {
  if (observed.has(repository)) return repository;
  const wrapper = wrapAppointmentMutations(repository, () =>
    publishAppointmentChange(wrapper),
  );
  observed.add(wrapper);
  return wrapper;
}
