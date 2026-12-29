import {
  localQueryTimestampKeyExpression,
  type SqlDatabase,
  type SqlExecutor,
  type SqlTransaction,
} from '@orot/storage';
import {
  deletionMarks,
  markerMatchesKind,
} from '../../storage/typedDeletionMarkers';
import { readCatalogObjects } from '../../storage/triggerDefinition';
import {
  heartActivityDayStatements,
  workoutInvalidation,
} from './heartActivityDaySchema';

/** All samples in a stored local day fall in the first or last prefix of
 * its sortable key. Seven of twelve whole-second digits give 100,000 s.
 * The writer proves adjacency, so even unusual calendar jumps fail closed.
 * Two indexed seeks avoid scanning all dates on each imported sample. */
export const dayBucket = (key: string) => `substr(${key}, 1, 7)`;

/** `named` selects the observation `r` that the trigger's row names. Without
 * it the trigger's row is the observation. */
function invalidate(row: 'NEW' | 'OLD', named?: string) {
  const instant = localQueryTimestampKeyExpression(
    named ? 'r.effective_at' : `${row}.effective_at`,
  );
  const source = named ? `FROM health_observations r WHERE ${named}` : '';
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
      ${rows.map(row => invalidate(row) + workoutInvalidation(row)).join('\n')}
    END`;
}

/** Derived schema in the existing SQLCipher catalog. One marker per local
 * date, including completed empty days. The marker owns all its groups.
 * A missing or pending marker always leaves the raw reader authoritative. */
function startupStatements() {
  const statements: string[] = [];
  statements.push(
    `CREATE TABLE IF NOT EXISTS health_quantity_days (
      date TEXT NOT NULL PRIMARY KEY, time_zone TEXT NOT NULL,
      from_key TEXT NOT NULL, to_key TEXT NOT NULL,
      bucket_from TEXT NOT NULL, bucket_to TEXT NOT NULL,
      algorithm INTEGER NOT NULL, engine TEXT NOT NULL, newest_ingested_key TEXT,
      heart_reach TEXT, heart_ingested_key TEXT
    )`,
  );
  for (const bound of ['from', 'to'])
    statements.push(
      `CREATE INDEX IF NOT EXISTS health_quantity_days_bucket_${bound} ON health_quantity_days (bucket_${bound})`,
    );
  // Do not coerce integer and real aggregates through text or JSON.
  statements.push(
    `CREATE TABLE IF NOT EXISTS health_quantity_day_totals (
      date TEXT NOT NULL, concept, unit, sensor, samples, minimum, maximum,
      mean, total, latest, last_at, first_at, newest_ingested_key TEXT NOT NULL
    )`,
  );
  statements.push(
    'CREATE INDEX IF NOT EXISTS health_quantity_day_totals_date ON health_quantity_day_totals (date)',
    ...heartActivityDayStatements,
  );
  statements.push(
    `CREATE TRIGGER IF NOT EXISTS health_quantity_days_removed AFTER DELETE ON health_quantity_days BEGIN
      DELETE FROM health_quantity_day_totals WHERE date = OLD.date;
      DELETE FROM health_quantity_day_heart WHERE date = OLD.date;
    END`,
  );
  // Empty-day markers have no contributor that could fire the interval
  // invalidation. Retire them once when the last observation is removed.
  statements.push(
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
    if (event !== 'INSERT') statements.push(observationTrigger(event, rows));
    statements.push(
      `CREATE TRIGGER IF NOT EXISTS health_quantity_days_staleness_${name} AFTER ${event} ON transcript_artifact_staleness
       WHEN (${guard}) AND EXISTS (SELECT 1 FROM health_quantity_days) BEGIN
         ${rows
           .map(row => {
             const named = `${row}.artifact_kind = 'health_observation' AND r.id = ${row}.artifact_id`;
             return invalidate(row, named) + workoutInvalidation(row, named);
           })
           .join('\n')}
       END`,
    );
  }
  // A total that was stored before the mark still contains the marked record.
  for (const marks of deletionMarks) {
    const named = 'r.id = NEW.source_id';
    statements.push(
      `CREATE TRIGGER IF NOT EXISTS health_quantity_days_marked_${marks} AFTER INSERT ON ${marks}
       WHEN EXISTS (SELECT 1 FROM health_quantity_days)
         AND EXISTS (SELECT 1 FROM health_observations WHERE id = NEW.source_id)
         AND ${markerMatchesKind(marks, 'NEW.source_id', "'health_observation'")} BEGIN
         ${invalidate('NEW', named)}${workoutInvalidation('NEW', named)}
       END`,
    );
  }
  return statements;
}

const startup = startupStatements();
const onInsert = observationTrigger('INSERT', ['NEW']);
// SQLite strips the optional CREATE clause. Keep the rest of each statement
// exact, including the invalidation body of a same-name trigger.
const catalog = [...startup, onInsert].map(statement => {
  const sql = statement.replace(' IF NOT EXISTS ', ' ');
  const [, kind, name] = sql.split(' ', 3);
  return { kind, name: name!, sql };
});
const catalogNames = catalog.map(entry => entry.name);
const names = JSON.stringify(catalogNames);
export const quantityDayCatalogProbe =
  'SELECT name, sql FROM main.sqlite_master WHERE name IN (SELECT value FROM json_each(?))';
export const quantityDayCatalogParameter = JSON.stringify(
  catalog.map(entry => entry.sql),
);

/** A fresh import intentionally lacks the INSERT guard. That state is safe
 * only while neither completion markers nor derived rows exist. Inspect both
 * before installing anything that might hide an interrupted restore. */
async function inspectCatalog(tx: SqlExecutor) {
  const cached = await readCatalogObjects(tx, catalogNames);
  const rows = cached
    ? cached.entries.map(({ name, sql }) => ({ name, sql }))
    : (await tx.execute(quantityDayCatalogProbe, [names])).rows;
  if (!rows.length) return 'absent';
  const current = new Map(rows.map(row => [row.name, row.sql]));
  const matches = catalog.every(({ name, sql }) => current.get(name) === sql);
  if (matches) return 'ready';
  if (
    current.size === startup.length &&
    !current.has('health_quantity_days_observation_insert') &&
    catalog.slice(0, -1).every(({ name, sql }) => current.get(name) === sql)
  ) {
    const existing = await tx.execute(
      `SELECT 1 WHERE EXISTS (SELECT 1 FROM health_quantity_days)
        OR EXISTS (SELECT 1 FROM health_quantity_day_totals)
        OR EXISTS (SELECT 1 FROM health_quantity_day_heart)`,
    );
    if (!existing.rows.length) return 'empty';
  }
  return 'partial';
}

async function installCatalog(tx: SqlExecutor, filling: boolean) {
  const state = await inspectCatalog(tx);
  if (state === 'partial') {
    // Only the derived tables and their own guards are disposable. A
    // missing group table can leave a dangling DELETE trigger, so do not
    // rely on that trigger to clear groups or on a marker to find orphans.
    // An older catalog without the heart groups is retired the same way.
    for (const entry of catalog)
      if (entry.kind === 'TRIGGER')
        await tx.execute(`DROP TRIGGER IF EXISTS main.${entry.name}`);
    for (const entry of catalog)
      if (entry.kind === 'TABLE')
        await tx.execute(`DROP TABLE IF EXISTS main.${entry.name}`);
  }
  if (!filling || state === 'absent' || state === 'partial')
    for (const sql of startup) await tx.execute(sql);
  // Never put a per-sample INSERT trigger on the initial import. The guard
  // and first coverage marker become visible in one batch transaction.
  if (filling && state !== 'ready') await tx.execute(onInsert);
}

/** A warm connection can outlive a partial restore that removed any
 * derived table or column. SQLite resolves every name while preparing,
 * before the catalog proof in the statement can run. Only a missing
 * derived table, or a missing column of the markers (alias `m`) or of the
 * stored groups (alias `t`), means the derived catalog is incomplete; the
 * caller then repeats its raw statement in the same snapshot. Raw
 * statements never use these aliases, so any other failure propagates. */
export function isIncompleteQuantityDayCatalog(error: unknown) {
  return /\bno such (?:table: (?:main\.)?health_quantity_day\w*|column: [mt]\.\w+)\b/iu.test(
    String(error),
  );
}

export function ensureQuantityInsertGuard(tx: SqlTransaction) {
  return installCatalog(tx, true);
}

/** Setup normally owns a transaction. A direct database caller must also
 * roll back retirement and replacement together if any DDL fails. */
export async function ensureHealthQuantityDayTotals(executor: SqlExecutor) {
  const database: Partial<SqlDatabase> = executor;
  if (database.transaction)
    return database.transaction(tx => installCatalog(tx, false));
  await installCatalog(executor, false);
}

/** Advance when group membership, ordering or stored value semantics change.
 * Version 2 adds the heart-rate overlap groups and their marker proof.
 * SQLite's own source identity also fences changes to floating-point SUM/AVG. */
export const quantityAlgorithm = 2;

/** The read and background writer agree on what makes a day reusable.
 * NULL means pending. An empty string represents a proven empty day. */
export function provenDayJoin(zone: string, definitions: string) {
  return `LEFT JOIN health_quantity_days m ON m.date = d.date
    AND m.time_zone = ${zone} AND m.from_key = d.from_key AND m.to_key = d.to_key
    AND m.algorithm = ${quantityAlgorithm} AND m.engine = sqlite_source_id()
    AND m.newest_ingested_key IS NOT NULL AND (
      SELECT count(*) FROM main.sqlite_master
      WHERE name GLOB 'health_quantity_day*'
        AND sql IN (SELECT value FROM json_each(${definitions}))
    ) = ${catalog.length}`;
}
