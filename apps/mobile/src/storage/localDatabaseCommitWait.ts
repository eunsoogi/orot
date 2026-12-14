/** Reuse one bounded, connection-local SQLite wait for a short commit lock.
 * This never retries a request, starts a transaction, or grants read access. */
export const localDatabaseCommitWaitSql = 'PRAGMA busy_timeout = 120';
