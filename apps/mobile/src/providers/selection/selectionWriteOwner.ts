import { createCredentialMutationOwner } from '../../agent/execution/credentialMutation';

const owners = new Map<
  string,
  ReturnType<typeof createCredentialMutationOwner>
>();
export function selectionOwner(service: string) {
  let owner = owners.get(service);
  if (!owner) {
    owner = createCredentialMutationOwner();
    owners.set(service, owner);
  }
  return owner;
}
const selectionWrites = new Map<string, Promise<unknown>>();
/** Same-service writers must settle in request order; unrelated slots stay independent. */
export function serializeSelectionWrite<T>(
  service: string,
  write: () => Promise<T>,
) {
  const next = (selectionWrites.get(service) ?? Promise.resolve())
    .catch(() => undefined)
    .then(write)
    .finally(() => {
      if (selectionWrites.get(service) === next)
        selectionWrites.delete(service);
    });
  selectionWrites.set(service, next);
  return next;
}
