/** Where the stored records cannot be opened, and whether the person may
 * choose to start again with an empty database. */
export type StoredDataRecovery =
  // A key survived (iOS keeps Keychain items when an app is deleted) but
  // this container has no database: starting fresh is offered.
  | 'file-missing'
  // A database or its first-run marker exists without its key: starting fresh
  // is offered, and it moves the database aside instead of replacing it.
  | 'key-missing'
  // SQLite sidecars remain without the main file: nothing may replace them.
  | 'partial';

function codeOf(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error
    ? error.code
    : undefined;
}

/** The storage open failure itself, also when a caller wrapped it with its
 * own step (as the assistant settings load does). */
function storageCause(error: unknown): unknown {
  return error instanceof Error && 'stage' in error && 'cause' in error
    ? error.stage === 'storage-open'
      ? error.cause
      : undefined
    : error;
}

/** Classifies an encrypted storage open failure that describes the stored
 * files themselves, by the fixed error codes of `@orot/storage`. */
export function storedDataRecovery(
  error: unknown,
): StoredDataRecovery | undefined {
  switch (codeOf(storageCause(error))) {
    case 'EXISTING_DATABASE_FILE_MISSING':
      return 'file-missing';
    case 'EXISTING_DATABASE_KEY_MISSING':
      return 'key-missing';
    case 'PARTIAL_DATABASE_FILE_SET':
      return 'partial';
    default:
      return undefined;
  }
}
