import type { SqlExecutor } from '@orot/storage';
import { readCatalogObjects } from './triggerDefinition';

export const recentAgentMemoryTapTable = 'agent_memory_recent_tap_v1';
export const recentAgentMemoryTapSequence =
  'agent_memory_recent_tap_sequence_v1';
const sequence = recentAgentMemoryTapSequence;
const sourceTable = 'agent_memory_records';
const tables = [
  [
    recentAgentMemoryTapTable,
    `CREATE TABLE ${recentAgentMemoryTapTable} (id TEXT PRIMARY KEY, stamp INTEGER NOT NULL CHECK(typeof(stamp)='integer' AND stamp>0))`,
  ],
  [
    sequence,
    `CREATE TABLE ${sequence} (singleton INTEGER PRIMARY KEY CHECK(singleton=1), value INTEGER NOT NULL CHECK(typeof(value)='integer' AND value>0))`,
  ],
] as const;
const counterAttestGuard = `NEW.recent_metadata_version=1 AND NEW.recent_legacy_pending=0
           AND NOT EXISTS (SELECT 1 FROM ${recentAgentMemoryTapTable} WHERE id=NEW.id)`;
const triggers = [
  ['insert', 'AFTER INSERT'],
  ['rewrite', 'AFTER UPDATE OF id, record_json'],
  ['attest', 'AFTER UPDATE OF recent_metadata_version'],
  ['remove', 'AFTER DELETE'],
].map(([action, event]) => {
  const name = 'agent_memory_recent_tap_' + action;
  const guard = action === 'attest' ? `WHEN ${counterAttestGuard}` : '';
  const attach = `UPDATE ${sequence} SET value=value+1 WHERE singleton=1;
      INSERT OR REPLACE INTO ${recentAgentMemoryTapTable} (id,stamp)
        VALUES (NEW.id,(SELECT value FROM ${sequence} WHERE singleton=1));`;
  const detach = `DELETE FROM ${recentAgentMemoryTapTable} WHERE id=OLD.id;`;
  const body =
    action === 'remove'
      ? detach
      : action === 'rewrite'
        ? detach + attach
        : attach;
  return [
    name,
    `CREATE TRIGGER ${name} ${event} ON ${sourceTable}
      ${guard} BEGIN ${body} END`,
  ] as const;
});
const members = [
  ...tables.map(([name, sql]) => ({ name, sql, type: 'table', table: name })),
  ...triggers.map(([name, sql]) => ({
    name,
    sql,
    type: 'trigger',
    table: sourceTable,
  })),
];
/** The same installed source event bodies are the scalar sequence owner. */
export function recentAgentMemoryTapCounterEvents() {
  const eventKinds = [
    'INSERT',
    'UPDATE OF id, record_json',
    'UPDATE OF recent_metadata_version',
  ] as const;
  return eventKinds.map((event, index) => ({
    table: sourceTable,
    event,
    guard: index === 2 ? counterAttestGuard : '1',
    increments: [1],
    sql: triggers[index]![1],
  }));
}
export const recentAgentMemoryTapNames = members.map(member => member.name);
const normalize = (sql: string) => sql.trim().replace(/\s+/gu, ' ');

export function hasRecentAgentMemoryTapMembers(
  rows: readonly Record<string, unknown>[],
) {
  return members.every(member =>
    rows.some(
      row =>
        row.name === member.name &&
        row.type === member.type &&
        row.tbl_name === member.table &&
        typeof row.sql === 'string' &&
        normalize(row.sql) === normalize(member.sql),
    ),
  );
}

export function recentAgentMemoryTapCookie(
  rows: readonly Record<string, unknown>[],
) {
  const cookie = rows[0]?.tap_schema_cookie;
  return typeof cookie === 'number' &&
    Number.isSafeInteger(cookie) &&
    hasRecentAgentMemoryTapMembers(rows)
    ? cookie
    : undefined;
}

export async function readRecentAgentMemoryTapSchema(tx: SqlExecutor) {
  const cached = await readCatalogObjects(tx, recentAgentMemoryTapNames);
  if (cached) {
    return {
      rows: cached.entries.map(entry => ({
        name: entry.name,
        sql: entry.sql,
        type: entry.type,
        tbl_name: entry.table,
        tap_schema_cookie: cached.schemaVersion,
      })),
    };
  }
  return tx.execute(
    'SELECT name,sql,type,tbl_name,schema_version AS tap_schema_cookie FROM sqlite_master CROSS JOIN pragma_schema_version WHERE name IN (?,?,?,?,?,?)',
    recentAgentMemoryTapNames,
  );
}

/** Previous canonical owners enrolled only Recent-eligible rows. Model reads
 * can also consume restored or linked memories that do not belong to Recent.
 * Enroll missing physical rows before publication without changing eligibility,
 * source records, or an existing stamp. A new counter value cannot resurrect
 * a retired receipt even if the source row survived. Unknown catalogs or
 * unproved counters retain strict original-read admission. */
async function enrollMissingMemoryIncarnations(tx: SqlExecutor) {
  const missing = `EXISTS (SELECT 1 FROM ${sourceTable} m
    WHERE NOT EXISTS (SELECT 1 FROM ${recentAgentMemoryTapTable} r WHERE r.id=m.id))`;
  const { rows } = await tx.execute(
    `SELECT s.value FROM ${sequence} s WHERE s.singleton=1
      AND typeof(s.value)='integer' AND s.value>0 AND ${missing}
      AND NOT EXISTS (SELECT 1 FROM ${recentAgentMemoryTapTable} r WHERE r.stamp>s.value)`,
  );
  const value = rows[0]?.value;
  if (
    rows.length !== 1 ||
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value >= Number.MAX_SAFE_INTEGER
  )
    return;
  const advanced = await tx.execute(
    `UPDATE ${sequence} SET value=value+1 WHERE singleton=1 AND value=?`,
    [value],
  );
  if (advanced.rowsAffected !== 1)
    throw new Error('Memory incarnation enrollment lost its sequence.');
  const enrolled = await tx.execute(
    `INSERT INTO ${recentAgentMemoryTapTable} (id,stamp)
      SELECT m.id,? FROM ${sourceTable} m WHERE NOT EXISTS
        (SELECT 1 FROM ${recentAgentMemoryTapTable} r WHERE r.id=m.id)`,
    [value + 1],
  );
  if (!enrolled.rowsAffected)
    throw new Error('Memory incarnation enrollment lost its source rows.');
}

/** Exact primary setup only. Unknown partial/opaque schemas are never repaired here. */
export async function installRecentAgentMemoryTapSchema(tx: SqlExecutor) {
  const result = await readRecentAgentMemoryTapSchema(tx);
  if (result.rows.length !== 0) {
    if (hasRecentAgentMemoryTapMembers(result.rows))
      await enrollMissingMemoryIncarnations(tx);
    return;
  }
  for (const [, statement] of tables) await tx.execute(statement);
  await tx.execute(`INSERT INTO ${sequence} VALUES (1,1)`);
  await tx.execute(
    `INSERT INTO ${recentAgentMemoryTapTable} (id,stamp)
      SELECT id,1 FROM ${sourceTable}`,
  );
  for (const [, statement] of triggers) await tx.execute(statement);
}
