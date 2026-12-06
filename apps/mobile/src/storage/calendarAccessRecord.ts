import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { CalendarAccessState } from '../calendar/types';

const table = 'calendar_access_record';

// Calendar access only governs reading the Calendar again (sync). Reports,
// questions and citations saved while access was granted stay as saved, so
// no display reads or waits for this record.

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
    await tx.execute(
      `CREATE TABLE IF NOT EXISTS ${table} (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        full_access INTEGER NOT NULL CHECK (full_access IN (0, 1))
      )`,
    );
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
