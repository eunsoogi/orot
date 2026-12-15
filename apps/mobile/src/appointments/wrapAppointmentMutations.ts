import type { AppointmentRepository } from '@orot/storage';

/** Wrap only mutating appointment repository methods with a post-commit hook, preserving read and cache identity. */
export function wrapAppointmentMutations(
  repository: AppointmentRepository,
  onCommitted: () => void | Promise<void>,
): AppointmentRepository {
  async function committed<T>(mutation: () => Promise<T>): Promise<T> {
    const result = await mutation();
    await onCommitted();
    return result;
  }

  return {
    // Preserve exact local verdict reuse; only appointment mutations run the post-commit hook.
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
}
