import type { AppointmentRepository } from '@orot/storage';

const owners = new WeakMap<
  AppointmentRepository,
  { owner: object; current: () => boolean }
>();
const keys = new WeakMap<object, number>();
let nextKey = 0;

/** A new repository adapter can still own the same encrypted record store. */
export function bindAppointmentRepositoryOwner(
  repository: AppointmentRepository,
  owner: object,
  current: () => boolean,
) {
  owners.set(repository, { owner, current });
  return repository;
}

export function appointmentRepositoryOwnerKey(
  repository: AppointmentRepository,
) {
  const owner = owners.get(repository)?.owner ?? repository;
  let key = keys.get(owner);
  if (key === undefined) {
    key = ++nextKey;
    keys.set(owner, key);
  }
  return key;
}

export function isCurrentAppointmentRepository(
  repository: AppointmentRepository,
) {
  return owners.get(repository)?.current() ?? true;
}

export function inheritAppointmentRepositoryOwner(
  wrapper: AppointmentRepository,
  repository: AppointmentRepository,
) {
  const scope = owners.get(repository);
  return bindAppointmentRepositoryOwner(
    wrapper,
    scope?.owner ?? repository,
    scope?.current ?? (() => true),
  );
}
