import {
  localQueryTimestampKeyExpression,
  type SqlExecutor,
  type SqlTransaction,
} from '@orot/storage';

/** All samples in a stored local day fall in the first or last prefix of
 * its sortable key. Seven of twelve whole-second digits give 100,000 s.
 * The writer proves adjacency, so even unusual calendar jumps fail closed.
 * Two indexed seeks avoid scanning all dates on each imported sample. */
export const dayBucket = (key: string) => `substr(${key}, 1, 7)`;

function invalidate(row: 'NEW' | 'OLD', stale: boolean) {
  const instant = localQueryTimestampKeyExpression(
    stale ? 'r.effective_at' : `${row}.effective_at`,
  );
  const source = stale
    ? `FROM health_observations r WHERE ${row}.artifact_kind = 'health_observation' AND r.id = ${row}.artifact_id`
    : '';
  // Match the exact interval within the indexed candidates. A moved record
  // invalidates both instants, including when the old and new days differ.
  return `DELETE FROM health_quantity_days WHERE date IN (
      SELECT d.date FROM (SELECT ${instant} AS at_key ${source}) x
      CROSS JOIN health_quantity_days d
      WHERE (d.bucket_from = ${dayBucket('x.at_key')} OR d.bucket_to = ${dayBucket('x.at_key')})
        AND d.from_key <= x.at_key AND d.to_key > x.at_key
    );`;
}

function observationTrigger(
  event: 'INSERT' | 'UPDATE' | 'DELETE',
  rows: readonly ('OLD' | 'NEW')[],
) {
  return `CREATE TRIGGER IF NOT EXISTS health_quantity_days_observation_${event.toLowerCase()} AFTER ${event} ON health_observations
    WHEN EXISTS (SELECT 1 FROM health_quantity_days) BEGIN
      ${rows.map(row => invalidate(row, false)).join('\n')}
    END`;
}

const insertGuard = `EXISTS (SELECT 1 FROM main.sqlite_master
  WHERE type = 'trigger' AND tbl_name = 'health_observations'
    AND name = 'health_quantity_days_observation_insert')`;

/** A first import has no derived days to invalidate. Keep its INSERT program
 * unchanged until the first fill, then install the guard in the very same
 * transaction as the first marker. A restored catalog missing the guard
 * cannot vouch for any existing markers, even outside this batch. */
export async function ensureQuantityInsertGuard(tx: SqlTransaction) {
  const { rows } = await tx.execute(`SELECT 1 WHERE ${insertGuard}`);
  if (rows.length) return;
  await tx.execute('DELETE FROM health_quantity_days');
  await tx.execute(observationTrigger('INSERT', ['NEW']));
}

/** Derived schema in the existing SQLCipher catalog. One marker per local
 * date, including completed empty days. The marker owns all its groups.
 * A missing or pending marker always leaves the raw reader authoritative. */
export async function ensureHealthQuantityDayTotals(executor: SqlExecutor) {
  await executor.execute(
    `CREATE TABLE IF NOT EXISTS health_quantity_days (
      date TEXT NOT NULL PRIMARY KEY, time_zone TEXT NOT NULL,
      from_key TEXT NOT NULL, to_key TEXT NOT NULL,
      bucket_from TEXT NOT NULL, bucket_to TEXT NOT NULL,
      algorithm INTEGER NOT NULL, engine TEXT NOT NULL, newest_ingested_key TEXT
    )`,
  );
  for (const bound of ['from', 'to'])
    await executor.execute(
      `CREATE INDEX IF NOT EXISTS health_quantity_days_bucket_${bound} ON health_quantity_days (bucket_${bound})`,
    );
  // Do not coerce integer and real aggregates through text or JSON.
  await executor.execute(
    `CREATE TABLE IF NOT EXISTS health_quantity_day_totals (
      date TEXT NOT NULL, concept, unit, sensor, samples, minimum, maximum,
      mean, total, latest, last_at, first_at, newest_ingested_key TEXT NOT NULL
    )`,
  );
  await executor.execute(
    'CREATE INDEX IF NOT EXISTS health_quantity_day_totals_date ON health_quantity_day_totals (date)',
  );
  await executor.execute(
    `CREATE TRIGGER IF NOT EXISTS health_quantity_days_removed AFTER DELETE ON health_quantity_days BEGIN
      DELETE FROM health_quantity_day_totals WHERE date = OLD.date;
    END`,
  );
  // Empty-day markers have no contributor that could fire the interval
  // invalidation. Retire them once when the last observation is removed.
  await executor.execute(
    `CREATE TRIGGER IF NOT EXISTS health_quantity_days_emptied AFTER DELETE ON health_observations
     WHEN NOT EXISTS (SELECT 1 FROM health_observations) BEGIN
       DELETE FROM health_quantity_days;
     END`,
  );
  for (const event of ['INSERT', 'UPDATE', 'DELETE'] as const) {
    const rows: ('OLD' | 'NEW')[] =
      event === 'INSERT'
        ? ['NEW']
        : event === 'DELETE'
          ? ['OLD']
          : ['OLD', 'NEW'];
    const guard = rows
      .map(row => `${row}.artifact_kind = 'health_observation'`)
      .join(' OR ');
    const name = event.toLowerCase();
    if (event !== 'INSERT')
      await executor.execute(observationTrigger(event, rows));
    await executor.execute(
      `CREATE TRIGGER IF NOT EXISTS health_quantity_days_staleness_${name} AFTER ${event} ON transcript_artifact_staleness
       WHEN (${guard}) AND EXISTS (SELECT 1 FROM health_quantity_days) BEGIN
         ${rows.map(row => invalidate(row, true)).join('\n')}
       END`,
    );
  }
}

/** Advance when group membership, ordering or stored value semantics change.
 * SQLite's own source identity also fences changes to floating-point SUM/AVG. */
export const quantityAlgorithm = 1;

/** The read and background writer agree on what makes a day reusable.
 * NULL means pending. An empty string represents a proven empty day. */
export function provenDayJoin(zone: string) {
  return `LEFT JOIN health_quantity_days m ON m.date = d.date
    AND m.time_zone = ${zone} AND m.from_key = d.from_key AND m.to_key = d.to_key
    AND m.algorithm = ${quantityAlgorithm} AND m.engine = sqlite_source_id()
    AND m.newest_ingested_key IS NOT NULL AND ${insertGuard}`;
}
