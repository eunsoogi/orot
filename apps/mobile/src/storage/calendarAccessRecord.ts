import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { CalendarAccessState } from '../calendar/types';

const table = 'calendar_access_record';

/** Store the calendar access the app last observed. The app-wide calendar
 * sync owner reports it at launch, on a foreground return and after an
 * access request; a stored value is only rewritten when it changes. */
export async function recordCalendarAccess(
  database: SqlDatabase,
  access: CalendarAccessState,
) {
  const full = access === 'fullAccess' ? 1 : 0;
  // A read first: an unchanged value never writes, so it cannot retire
  // protected reads that are running at launch. No row means full access.
  if (((await readFullAccess(database)) ?? 1) === full) return;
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
      [full],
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

/** Access, not validation: whether calendar access was last observed as
 * withdrawn. Reads only the stored value, never the calendar itself. */
export async function calendarAccessWithdrawn(tx: SqlExecutor) {
  return (await readFullAccess(tx)) === 0;
}
