import { createSignal } from '../../storage/createSignal';

/** The stored transfer consents, or the overseas choice beside them. Each is withdrawn alone. */
export type ConsentWithdrawal = 'transfers' | 'overseas';

let revision = 0;
const unfinished = new Set<ConsentWithdrawal>();
const changes = createSignal();
/** A mounted preference rechecks both the start and the durable completion of a withdrawal. */
export const subscribeConsentRevision = changes.subscribe;

/** Revocation also invalidates approvals already cached inside active workflows. */
export const consentRevision = () => revision;
/** No consent is used while any withdrawal is not completely stored. */
export const canReuseConsent = () => unfinished.size === 0;
/** Whether this withdrawal started and was not completely stored yet. */
export const isWithdrawalUnfinished = (withdrawal: ConsentWithdrawal) =>
  unfinished.has(withdrawal);
export function beginConsentReset(withdrawal: ConsentWithdrawal = 'transfers') {
  revision += 1;
  unfinished.add(withdrawal);
  changes.notify();
}
/** One finished withdrawal never ends the stop of another one that failed. */
export function finishConsentReset(withdrawal?: ConsentWithdrawal) {
  if (withdrawal) unfinished.delete(withdrawal);
  else unfinished.clear();
  changes.notify();
}
