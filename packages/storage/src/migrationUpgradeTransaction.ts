import type { SqlDatabase, SqlExecutor } from './sql';

/** Report only an admitted in-transaction upgrade and its actual settlement. */
export async function observeMigrationUpgradeTransaction(
  database: SqlDatabase,
  observeUpgrade: ((running: boolean) => void) | undefined,
  migrate: (tx: SqlExecutor, startUpgrade: () => void) => Promise<void>,
): Promise<void> {
  let started = false;
  const publish = (running: boolean) => {
    try {
      observeUpgrade?.(running);
    } catch {
      // Display observers must not roll back or mask a real migration.
    }
  };
  try {
    await database.transaction((tx) =>
      migrate(tx, () => {
        if (started) return;
        started = true;
        publish(true);
      }),
    );
  } finally {
    // The native transaction promise includes commit and rollback, not just its callback.
    if (started) publish(false);
  }
}
