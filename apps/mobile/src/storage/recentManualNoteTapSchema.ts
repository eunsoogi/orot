import {
  localConversationMemoryIdPrefix,
  type SqlExecutor,
} from '@orot/storage';
import { readCatalogObjects } from './triggerDefinition';

export const recentManualNoteTapTable = 'manual_note_recent_tap_v1';
export const recentManualNoteTapSequence = 'manual_note_recent_tap_sequence_v1';

const sourceTable = 'manual_history_entries';
const sequence = recentManualNoteTapSequence;
const receipt = recentManualNoteTapTable;
const exactManualNote = (row: string) =>
  `${row}.entry_kind='note' AND substr(${row}.id,1,${localConversationMemoryIdPrefix.length})='${localConversationMemoryIdPrefix}'`;
const oldNote = exactManualNote('OLD');
const newNote = exactManualNote('NEW');
const advance = `UPDATE ${sequence} SET value=value+1 WHERE singleton=1 AND (${newNote});`;
const attach = `INSERT OR REPLACE INTO ${receipt} (id,stamp)
  SELECT NEW.id,value FROM ${sequence} WHERE singleton=1 AND (${newNote});`;
const detach = `DELETE FROM ${receipt} WHERE id=OLD.id;`;

const tables = [
  {
    name: receipt,
    type: 'table',
    table: receipt,
    sql: `CREATE TABLE ${receipt} (id TEXT PRIMARY KEY, stamp INTEGER NOT NULL CHECK(typeof(stamp)='integer' AND stamp>0))`,
  },
  {
    name: sequence,
    type: 'table',
    table: sequence,
    sql: `CREATE TABLE ${sequence} (singleton INTEGER PRIMARY KEY CHECK(singleton=1), value INTEGER NOT NULL CHECK(typeof(value)='integer' AND value>0))`,
  },
] as const;
const triggers = [
  ['insert', 'AFTER INSERT', newNote, advance + attach],
  [
    'rewrite',
    'AFTER UPDATE',
    `(${oldNote}) OR (${newNote})`,
    detach + advance + attach,
  ],
  ['remove', 'AFTER DELETE', oldNote, detach],
].map(([action, event, guard, body]) => {
  const name = 'manual_note_recent_tap_' + action;
  return {
    name,
    type: 'trigger',
    table: sourceTable,
    sql: `CREATE TRIGGER ${name} ${event} ON ${sourceTable} WHEN ${guard} BEGIN ${body} END`,
  } as const;
});
const members = [...tables, ...triggers];
const normalize = (sql: string) => sql.trim().replace(/\s+/gu, ' ');

const memberNames = members.map(member => member.name);

async function readSchema(tx: SqlExecutor) {
  const cached = await readCatalogObjects(tx, memberNames);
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
    'SELECT name,sql,type,tbl_name,schema_version AS tap_schema_cookie FROM sqlite_master CROSS JOIN pragma_schema_version WHERE name IN (?,?,?,?,?)',
    memberNames,
  );
}

/** Setup only on the already-owned canonical startup transaction. Unknown or
 * partially installed receipts are never repaired or inferred during a tap. */
export async function installRecentManualNoteTapSchema(tx: SqlExecutor) {
  if ((await readSchema(tx)).rows.length !== 0) return;
  for (const { sql } of tables) await tx.execute(sql);
  await tx.execute(`INSERT INTO ${sequence} VALUES (1,1)`);
  await tx.execute(
    `INSERT INTO ${receipt} (id,stamp) SELECT h.id,1 FROM ${sourceTable} h WHERE ${exactManualNote('h')}`,
  );
  for (const { sql } of triggers) await tx.execute(sql);
}

export async function readRecentManualNoteTapCookie(tx: SqlExecutor) {
  const rows = (await readSchema(tx)).rows;
  const cookie = rows[0]?.tap_schema_cookie;
  if (
    typeof cookie !== 'number' ||
    !Number.isSafeInteger(cookie) ||
    !members.every(member =>
      rows.some(
        row =>
          row.name === member.name &&
          row.type === member.type &&
          row.tbl_name === member.table &&
          typeof row.sql === 'string' &&
          normalize(row.sql) === normalize(member.sql),
      ),
    )
  )
    return;
  return cookie;
}

export async function readRecentManualNoteTipStamps(
  tx: SqlExecutor,
  ids: readonly string[],
) {
  if (!ids.length) return new Map<string, string>();
  // Drive from the bounded page IDs via CROSS JOIN so SQLite uses the primary
  // key instead of scanning every manual note through manual_history_kind_date_idx.
  const rows = (
    await tx.execute(
      `SELECT h.id,CAST(r.stamp AS TEXT) AS stamp FROM json_each(?) wanted
       CROSS JOIN ${sourceTable} h ON h.id=wanted.value
       JOIN ${receipt} r ON r.id=h.id
       JOIN ${sequence} s ON s.singleton=1 AND typeof(s.value)='integer' AND s.value>=r.stamp
       WHERE ${exactManualNote('h')}
         AND NOT EXISTS (SELECT 1 FROM ${sourceTable} successor WHERE successor.supersedes_id=h.id)`,
      [JSON.stringify(ids)],
    )
  ).rows;
  return new Map(
    rows.flatMap(({ id, stamp }) =>
      typeof id === 'string' &&
      typeof stamp === 'string' &&
      /^[1-9][0-9]{0,18}$/u.test(stamp)
        ? [[id, stamp] as const]
        : [],
    ),
  );
}

/** Only the explicit correction UX can transfer the selected read to the
 * committed direct successor; never fall forward from a stale tap. */
export async function readRecentManualNoteCorrectionStamp(
  tx: SqlExecutor,
  original: string,
  originalStamp: string,
  successor: string,
) {
  const [row] = (
    await tx.execute(
      `SELECT CAST(r.stamp AS TEXT) AS stamp FROM ${sourceTable} h
        JOIN ${receipt} r ON r.id=h.id
        JOIN ${sequence} s ON s.singleton=1 AND typeof(s.value)='integer' AND s.value>=r.stamp
        JOIN ${sourceTable} p ON p.id=h.supersedes_id
        JOIN ${receipt} pr ON pr.id=p.id
        WHERE h.id=? AND p.id=? AND CAST(pr.stamp AS TEXT)=?
          AND ${exactManualNote('h')} AND ${exactManualNote('p')}
          AND NOT EXISTS (SELECT 1 FROM ${sourceTable} n WHERE n.supersedes_id=h.id)`,
      [successor, original, originalStamp],
    )
  ).rows;
  const stamp = row?.stamp;
  return typeof stamp === 'string' && /^[1-9][0-9]{0,18}$/u.test(stamp)
    ? stamp
    : undefined;
}
