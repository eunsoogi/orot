/** The phase of the encrypted storage open that was running when it failed.
 * Observation only: recording a step never changes which open succeeds,
 * fails or retires. Only fixed labels are kept. */
export type StorageOpenStep =
  // File state, first-install key and the native canonical factory offer.
  | 'native-open'
  // Keychain key resolution before the generic SQLCipher open.
  | 'generic-key'
  // Schema read, migrations and startup indexes on the opened connection.
  | 'migration'
  // App-level setup on the migrated connection (Visit periods, retention).
  | 'local-setup'
  // The native factory's committed readback and owner publication.
  | 'publication';

let failedStep: StorageOpenStep | undefined;

/** Called once per open attempt: the step it failed in, or undefined when it
 * succeeded, so a later unrelated failure never inherits an old step. */
export function noteStorageOpenOutcome(step: StorageOpenStep | undefined) {
  failedStep = step;
}

/** The step the latest settled open failed in. A cached rejected open (an
 * unconfirmed retirement) keeps reporting the step of its original failure. */
export function lastStorageOpenFailureStep(): StorageOpenStep | undefined {
  return failedStep;
}
