import { STORAGE_TABLES, type SqlDatabase } from '@orot/storage';
import { captureIndependentReadRevision } from '../../storage/protectedReadRevision';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';

// Conservatively include every typed evidence table, plus the manual and diet
// stores that do not live in the typed record map. A hit never claims eligibility.
const tables = [
  ...Object.values(STORAGE_TABLES).map(item => item.table),
  'manual_history_entries',
  'meal_entries',
];
const sql = `SELECT (${tables
  .map(table => `EXISTS (SELECT 1 FROM ${table} LIMIT 1)`)
  .join(' OR ')}) AS has_source`;

export async function readInitialOverviewAllHistoryAbsence(
  database: SqlDatabase,
  signal: AbortSignal,
  databaseCurrent: () => boolean,
  publish: (current?: () => boolean) => void,
) {
  const witness = createNativeProtectedDataWitness();
  const revision = captureIndependentReadRevision(database);
  if (!witness || !revision || signal.aborted || !witness.isForeground())
    return;
  let valid = true;
  const current = () =>
    valid && !signal.aborted && revision.current() && databaseCurrent();
  let stopWatch: (() => void) | undefined;
  let stopProtection: (() => void) | undefined;
  const retire = () => {
    if (!valid) return;
    valid = false;
    stopWatch?.();
    stopProtection?.();
    signal.removeEventListener('abort', retire);
    if (!signal.aborted) publish();
  };
  signal.addEventListener('abort', retire, { once: true });
  try {
    stopProtection = witness.subscribeToLoss(() => {
      if (stopProtection) retire();
    });
    stopWatch = revision.watch(retire);
    if (
      !stopWatch ||
      !(await witness.confirmAvailable()) ||
      !witness.isForeground() ||
      !current()
    )
      return retire();
    const result = await database.execute(sql);
    if (
      result.rows.length !== 1 ||
      result.rows[0]?.has_source !== 0 ||
      !(await witness.confirmAvailable()) ||
      !witness.isForeground() ||
      !current()
    )
      return retire();
    // The proof describes the database revision. Locking only interrupts
    // unfinished SQL, and must not restore the preparing caption.
    stopProtection();
    stopProtection = undefined;
    publish(current);
  } catch {
    retire();
  }
}
