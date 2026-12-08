import {
  ExistingDatabaseFileMissingError,
  ExistingDatabaseKeyMissingError,
  PartialDatabaseFileSetError,
} from '@orot/storage';
import { shouldLogStorageDiagnostics } from '../storage/secureDatabaseOpenDiagnostics';
import { isOverviewKeychainTemporarilyLocked } from '../storage/overviewKeychainReadiness';
import { isCanonicalRetirementUnconfirmed } from '../storage/canonicalRetirementState';
import { lastStorageOpenFailureStep } from '../storage/storageOpenStep';
import {
  errorKindLabel,
  messageDigestLabel,
  sqliteFailureLabel,
} from '../storage/storageFailureDetail';

/** Where an assistant settings load stopped. The stage separates the
 * encrypted storage open from the settings read itself. */
export type AppearanceLoadStage =
  'storage-open' | 'settings-table' | 'settings-row';

/** Carries only the fixed stage; the original error stays as `cause` for
 * in-process classification and is never formatted into a log line. */
export class AppearanceLoadError extends Error {
  // Assigned directly: Hermes does not guarantee the Error `cause` option.
  readonly cause: unknown;
  constructor(
    readonly stage: AppearanceLoadStage,
    cause: unknown,
  ) {
    super('The assistant settings could not be loaded.');
    this.name = 'AppearanceLoadError';
    this.cause = cause;
  }
}

/** Native and storage failures map to fixed codes by their fixed native text
 * or error class. Messages can contain paths or row data, so only the code
 * leaves this function. */
// A Map, so an inherited name such as `toString` can never become a code.
const nativeCodes: ReadonlyMap<string, string> = new Map(
  Object.entries({
    'Canonical database protection unavailable': 'PROTECTED_DATA_UNAVAILABLE',
    'Canonical startup owner retired': 'PROTECTED_DATA_UNAVAILABLE',
    'Canonical database key unavailable': 'KEYCHAIN_KEY_UNAVAILABLE',
    'Canonical first-run marker unavailable': 'KEYCHAIN_MARKER_UNAVAILABLE',
    'The database initialization state is invalid.': 'KEYCHAIN_MARKER_INVALID',
    'Canonical database open failed': 'DATABASE_OPEN_FAILED',
    'Canonical database owner unavailable': 'DATABASE_OPEN_FAILED',
    'The canonical database factory was already reserved':
      'DATABASE_OPEN_RESERVED',
    'Canonical file unavailable': 'DATABASE_FILE_UNAVAILABLE',
    'The native canonical database was not published.':
      'CANONICAL_PUBLICATION_REFUSED',
    'Canonical database closure is unconfirmed.': 'CANONICAL_CLOSE_UNCONFIRMED',
  }),
);

function storageCode(error: unknown, migrating: boolean): string {
  // After an unconfirmed closure every open rethrows the original failure;
  // the retained retirement state names the condition that now blocks it.
  if (isCanonicalRetirementUnconfirmed()) return 'CANONICAL_CLOSE_UNCONFIRMED';
  if (isOverviewKeychainTemporarilyLocked(error)) return 'KEYCHAIN_LOCKED';
  if (error instanceof ExistingDatabaseKeyMissingError)
    return 'KEYCHAIN_KEY_MISSING';
  if (error instanceof ExistingDatabaseFileMissingError)
    return 'DATABASE_FILE_MISSING';
  if (error instanceof PartialDatabaseFileSetError)
    return 'DATABASE_FILE_PARTIAL';
  const message =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.message
        : '';
  const code = nativeCodes.get(message);
  if (code) return code;
  if (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^-?\d+$/.test(error.code)
  )
    return 'KEYCHAIN_FAILED';
  // An unclassified failure while a schema upgrade was reported is attributed
  // to the migration; otherwise the open stage is all that is known.
  return migrating ? 'MIGRATION_FAILED' : 'STORAGE_OPEN_FAILED';
}

/** Fixed `stage` and `code` labels plus whether iOS protection or the scene
 * lifecycle interrupted the attempt. No health data, row contents, paths,
 * device identifiers or native messages are included. */
function stageAndCode(error: unknown, migrating: boolean) {
  const stage =
    error instanceof AppearanceLoadError ? error.stage : 'storage-open';
  const cause = error instanceof AppearanceLoadError ? error.cause : error;
  const code =
    stage === 'settings-row'
      ? 'SETTINGS_ROW_INVALID'
      : stage === 'settings-table'
        ? 'SETTINGS_READ_FAILED'
        : storageCode(cause, migrating);
  return { stage, cause, code };
}

export function classifyAppearanceLoadFailure(
  error: unknown,
  { interrupted, migrating }: { interrupted: boolean; migrating: boolean },
): string {
  const { stage, code } = stageAndCode(error, migrating);
  return `stage=assistant_settings_load step=${stage} code=${code} protection=${
    interrupted ? 'interrupted' : 'available'
  }`;
}

/** The code the recovery screen shows, so a failure a person repeats on a
 * device names its step without logs: load stage, storage open step, code,
 * SQLite result, error kind and message digest, all fixed labels. */
export function appearanceFailureCode(
  error: unknown,
  migrating: boolean,
): string {
  const { stage, cause, code } = stageAndCode(error, migrating);
  const step =
    stage === 'storage-open' ? (lastStorageOpenFailureStep() ?? '-') : '-';
  return [
    stage,
    step,
    code,
    sqliteFailureLabel(cause) ?? '-',
    errorKindLabel(cause),
    messageDigestLabel(cause),
  ].join('/');
}

/** Opt-in only, under the same setting as the encrypted storage open probe;
 * ordinary launches log nothing. */
export function reportAppearanceLoadFailure(diagnostic: string) {
  if (!shouldLogStorageDiagnostics()) return;
  console.error('Assistant settings load failed:', diagnostic);
}
