import { databaseLibraryPath, open } from './officialDatabaseClient';
import { localDatabaseCommitWaitSql } from './localDatabaseCommitWait';
import type { readIndependentOverviewSnapshot } from '../routes/overview/independentOverviewSnapshot';

/** Open only the existing encrypted database. Close must acknowledge physical
 * release so a same-owner writer can safely leave its reader drain barrier. */
export function openProtectedOverviewReader(
  name: string,
  key: string,
  waitForShortCommit = false,
): ReturnType<Parameters<typeof readIndependentOverviewSnapshot>[0]> & {
  /** Stops the running native statement (sqlite3_interrupt). */
  interrupt(): void;
} {
  const reader = open({
    name,
    location: databaseLibraryPath(),
    encryptionKey: key,
    readOnly: true,
    failOnCreate: true,
  });
  const closePhysical = Reflect.get(reader, 'closeOwnedPhysical') as
    (() => Promise<void>) | undefined;
  const missing = () =>
    new Error('The database reader has no native close receipt.');
  let configuration: ReturnType<typeof reader.execute> | undefined;
  async function configure() {
    if (typeof closePhysical !== 'function') throw missing();
    if (!waitForShortCommit) return;
    // This independent reader cannot inherit the writer's busy handler.
    // Set it once before either a statement or a transaction touches SQLite.
    configuration ??= reader.execute(localDatabaseCommitWaitSql);
    await configuration;
  }
  return {
    interrupt: () => reader.interrupt(),
    async execute(sql, bindings) {
      await configure();
      return reader.execute(sql, bindings);
    },
    async transaction(work) {
      await configure();
      return reader.transaction(work);
    },
    async close() {
      if (typeof closePhysical === 'function') {
        await closePhysical.call(reader);
        return;
      }
      // Dispose through the existing official close path, but do not
      // authorize a protected projection without its exact receipt.
      if (typeof reader.closeAsync === 'function') await reader.closeAsync();
      throw missing();
    },
  };
}
