import type { AppointmentRepository } from '@orot/storage';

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
        listener(wrapper);
      } catch {
        // Presentation failure cannot turn a committed appointment into a failed mutation.
      }
    }
    return result;
  }
  const wrapper: AppointmentRepository = {
    classificationCache: repository.classificationCache,
    list: () => repository.list(),
    create: input => committed(() => repository.create(input)),
    confirmCalendarEvent: input =>
      committed(() => repository.confirmCalendarEvent(input)),
    reconfirmCalendarEvent: (id, input) =>
      committed(() => repository.reconfirmCalendarEvent(id, input)),
    update: (id, changes) => committed(() => repository.update(id, changes)),
    cancel: id => committed(() => repository.cancel(id)),
  };
  observed.add(wrapper);
  return wrapper;
}
