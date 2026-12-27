import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { CalendarAccessState } from '../calendar/types';

const table = 'calendar_access_record';

// Calendar access only governs reading the Calendar again (sync). Reports,
// questions and citations saved while access was granted stay as saved: no
// display waits for this record, and a saved report's re-check reads it only
// to skip reading the Calendar again.

/** No row still means that access was not withdrawn. */
export async function setupCalendarAccessRecord(tx: SqlExecutor) {
  await tx.execute(
    `CREATE TABLE IF NOT EXISTS ${table} (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      full_access INTEGER NOT NULL CHECK (full_access IN (0, 1))
    )`,
  );
}

/** Store observed access. Nothing waits for this write; a failed write is
 * retried by the next observation. */
export async function storeCalendarAccess(
  database: SqlDatabase,
  access: CalendarAccessState,
) {
  // A read first: an unchanged value never writes, so it cannot retire
  // protected reads that are running at launch. No row means full access.
  const stored = access === 'fullAccess' ? 1 : 0;
  if (((await readFullAccess(database)) ?? 1) === stored) return;
  await database.transaction(async tx => {
    await setupCalendarAccessRecord(tx);
    await tx.execute(
      `INSERT INTO ${table} (singleton, full_access) VALUES (1, ?)
       ON CONFLICT(singleton) DO UPDATE SET full_access = excluded.full_access
       WHERE full_access IS NOT excluded.full_access`,
      [stored],
    );
  });
}

async function readFullAccess(tx: SqlExecutor) {
  const schema = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    [table],
  );
  if (!schema.rows.length) return undefined;
  const { rows } = await tx.execute(
    `SELECT full_access FROM ${table} WHERE singleton = 1`,
  );
  return rows[0]?.full_access;
}

/** Whether the stored record says Calendar access was withdrawn. No row
 * reads as not withdrawn; then reading the Calendar itself answers. */
export async function storedCalendarAccessWithdrawn(tx: SqlExecutor) {
  return (await readFullAccess(tx)) === 0;
}
