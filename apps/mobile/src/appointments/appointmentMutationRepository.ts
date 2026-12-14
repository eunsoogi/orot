import type { AppointmentRepository } from '@orot/storage';

type WrapMutation = <T>(mutation: () => Promise<T>) => Promise<T>;

/** Keep the original method receivers and cache; only durable mutation methods enter the supplied wrapper. */
export function appointmentMutationRepository(
  repository: AppointmentRepository,
  wrapMutation: WrapMutation,
): AppointmentRepository {
  return {
    classificationCache: repository.classificationCache,
    list: () => repository.list(),
    create: input => wrapMutation(() => repository.create(input)),
    confirmCalendarEvent: input =>
      wrapMutation(() => repository.confirmCalendarEvent(input)),
    reconfirmCalendarEvent: (id, input) =>
      wrapMutation(() => repository.reconfirmCalendarEvent(id, input)),
    update: (id, changes) => wrapMutation(() => repository.update(id, changes)),
    cancel: id => wrapMutation(() => repository.cancel(id)),
  };
}
