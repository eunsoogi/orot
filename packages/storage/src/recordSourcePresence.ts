import { STORAGE_TABLES } from './contracts';
import { recordMarkedDeleted } from './deletionMarks';
import type { SqlExecutor } from './sql';
import {
  fallbackProvenance,
  periodRecordKinds,
  singletonProvenance,
  singletonProvenanceValue,
} from './periodProvenanceIndexes';

/** Which of these source IDs nothing on this device stands for any more. A record
 * or a history entry can have the ID itself. A record imported from Apple Health
 * has its own ID and names the outside sample in its provenance, so an ID that
 * such a record names is present too. With `unmarked`, a record that a deletion
 * marked stands for nothing, although its row is still there. */
export async function listAbsentSourceIds(
  sql: SqlExecutor,
  ids: readonly string[],
  { unmarked = false } = {},
): Promise<string[]> {
  if (!ids.length) return [];
  const kept = (kind: string) =>
    unmarked
      ? `AND NOT (${recordMarkedDeleted('r.id', `'${kind}'`)}) AND NOT (${recordMarkedDeleted('wanted.value', `'${kind}'`)})`
      : '';
  const stored = [
    ...Object.entries(STORAGE_TABLES).map(([kind, { table }]) => [kind, table] as const),
    ['manual_history', 'manual_history_entries'] as const,
  ].map(
    ([kind, table]) => `EXISTS (SELECT 1 FROM ${table} r WHERE r.id = wanted.value ${kept(kind)})`,
  );
  return absentIds(sql, ids, [...stored, ...namedBy(kept)]);
}

/** Which of these cited IDs, none of a record's own row, no reader can use any
 * more. The ID is either a history entry that no correction replaced, or an
 * outside sample that a usable Apple Health import names. A record of another
 * origin can still name a deleted source, so it proves nothing. `usable` narrows
 * the rows `r` of a kind with SQL that starts with AND. */
export async function listUnusableSourceIds(
  sql: SqlExecutor,
  ids: readonly string[],
  usable: (kind: PeriodRecordKind) => string,
): Promise<string[]> {
  if (!ids.length) return [];
  // The unary plus keeps SQLite on the index of the named ID. Without it, the
  // planner takes the index of these two values and reads every imported row.
  const imported = `AND +json_extract(r.payload_json, '$.provenance.origin') = 'imported'
    AND +json_extract(r.payload_json, '$.provenance.source.system') = 'healthkit'`;
  const history = `EXISTS (SELECT 1 FROM manual_history_entries entry WHERE entry.id = wanted.value
    AND NOT EXISTS (SELECT 1 FROM manual_history_entries next WHERE next.supersedes_id = entry.id))`;
  return absentIds(sql, ids, [history, ...namedBy((kind) => `${imported} ${usable(kind)}`)]);
}

type PeriodRecordKind = (typeof periodRecordKinds)[keyof typeof periodRecordKinds];

/** The two shapes that the provenance indexes cover. */
const namedBy = (narrowed: (kind: PeriodRecordKind) => string) =>
  Object.entries(periodRecordKinds).flatMap(([table, kind]) => [
    `EXISTS (SELECT 1 FROM ${table} r WHERE ${singletonProvenance} AND ${singletonProvenanceValue} = wanted.value ${narrowed(kind)})`,
    `EXISTS (SELECT 1 FROM ${table} r WHERE ${fallbackProvenance} AND EXISTS (
      SELECT 1 FROM json_each(r.payload_json, '$.provenance.sourceRecordIds') source WHERE source.value = wanted.value) ${narrowed(kind)})`,
  ]);

async function absentIds(sql: SqlExecutor, ids: readonly string[], present: readonly string[]) {
  const { rows } = await sql.execute(
    `SELECT wanted.value AS id FROM json_each(?) wanted WHERE NOT (${present.join(' OR ')})`,
    [JSON.stringify(ids)],
  );
  return rows.map((row) => String(row.id));
}
