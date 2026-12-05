import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { CalendarAccessState } from '../calendar/types';
import { notifyLocalSourceDeleted } from './localDataClearEvents';

const table = 'calendar_access_record';
// The access this launch observed decides at once. A stored value from an
// earlier launch is not trusted (access may have been withdrawn while the app
// was closed), and a slow or failed write never delays hiding.
let observedFullAccess: boolean | undefined;
let hiddenWhileUnconfirmed = false;
const accessListeners = new Set<() => void>();

/** Open displays of calendar-built reports hide in the same turn as an
 * observed withdrawal, before any reread. */
export function subscribeCalendarAccess(listener: () => void) {
  accessListeners.add(listener);
  return () => {
    accessListeners.delete(listener);
  };
}

/** Synchronous: whether calendar-built reports are hidden right now. */
export function calendarAccessWithdrawnNow() {
  return observedFullAccess !== true;
}

/** Apply the calendar access the app observed, at once and in memory. A
 * change is announced so open displays read again and hide (or show). */
export function observeCalendarAccess(access: CalendarAccessState) {
  const full = access === 'fullAccess';
  const previous = observedFullAccess;
  observedFullAccess = full;
  const announce =
    previous === undefined ? full && hiddenWhileUnconfirmed : previous !== full;
  hiddenWhileUnconfirmed = false;
  // Unknown IDs: every open saved display reads again and applies the
  // observed access. Nothing else is read or checked.
  if (!announce) return;
  for (const listener of [...accessListeners]) listener();
  notifyLocalSourceDeleted('local');
}

/** Store observed access. Display never waits for this write; a failed write
 * is retried by the next observation. */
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

/** Observe, then store. Hiding never waits for the write. */
export async function recordCalendarAccess(
  database: SqlDatabase,
  access: CalendarAccessState,
) {
  observeCalendarAccess(access);
  await storeCalendarAccess(database, access);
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
 * observed in this launch. Never reads the calendar or waits for a write. */
export async function calendarAccessWithdrawn(_tx?: SqlExecutor) {
  if (observedFullAccess === undefined) {
    hiddenWhileUnconfirmed = true;
    return true;
  }
  return !observedFullAccess;
}

/** Test support: start as a new launch that has not observed access. */
export function forgetCalendarAccessObservation() {
  observedFullAccess = undefined;
  hiddenWhileUnconfirmed = false;
}
