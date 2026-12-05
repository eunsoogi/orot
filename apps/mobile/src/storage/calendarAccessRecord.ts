import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { CalendarAccessState } from '../calendar/types';
import { notifyLocalSourceDeleted } from './localDataClearEvents';

const table = 'calendar_access_record';
// A stored value from an earlier launch is not trusted: access may have been
// withdrawn while the app was closed. Until this launch observes access,
// calendar-built reports stay hidden as unconfirmed.
let observedThisLaunch = false;
let hiddenWhileUnconfirmed = false;

/** Store the calendar access the app observed. The app-wide calendar sync
 * owner reports it at launch and after an access request, and every return
 * to the foreground probes it. A stored value is only rewritten when it
 * changes. A change, or the first observation after a report was hidden as
 * unconfirmed, is announced so open displays read again at once. */
export async function recordCalendarAccess(
  database: SqlDatabase,
  access: CalendarAccessState,
) {
  const full = access === 'fullAccess' ? 1 : 0;
  // A read first: an unchanged value never writes, so it cannot retire
  // protected reads that are running at launch. No row means full access.
  const changed = ((await readFullAccess(database)) ?? 1) !== full;
  if (changed)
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
  const revealed = !observedThisLaunch && hiddenWhileUnconfirmed;
  observedThisLaunch = true;
  hiddenWhileUnconfirmed = false;
  // Unknown IDs: every open saved display reads again and applies the
  // stored access. Nothing else is read or checked.
  if (changed || revealed) notifyLocalSourceDeleted('local');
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

/** Access, not validation: whether calendar access is withdrawn or not yet
 * observed in this launch. Reads only the stored value, never the calendar. */
export async function calendarAccessWithdrawn(tx: SqlExecutor) {
  if (!observedThisLaunch) {
    hiddenWhileUnconfirmed = true;
    return true;
  }
  return (await readFullAccess(tx)) === 0;
}

/** Test support: start as a new launch that has not observed access. */
export function forgetCalendarAccessObservation() {
  observedThisLaunch = false;
  hiddenWhileUnconfirmed = false;
}
