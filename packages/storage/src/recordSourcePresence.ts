import { STORAGE_TABLES } from './contracts';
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
 * such a record names is present too. */
export async function listAbsentSourceIds(
  sql: SqlExecutor,
  ids: readonly string[],
): Promise<string[]> {
  if (!ids.length) return [];
  const stored = [
    ...Object.values(STORAGE_TABLES).map(({ table }) => table),
    'manual_history_entries',
  ].map((table) => `EXISTS (SELECT 1 FROM ${table} WHERE id = wanted.value)`);
  // These two shapes are the ones that the provenance indexes cover.
  const named = Object.keys(periodRecordKinds).flatMap((table) => [
    `EXISTS (SELECT 1 FROM ${table} WHERE ${singletonProvenance} AND ${singletonProvenanceValue} = wanted.value)`,
    `EXISTS (SELECT 1 FROM ${table} WHERE ${fallbackProvenance} AND EXISTS (
      SELECT 1 FROM json_each(${table}.payload_json, '$.provenance.sourceRecordIds') source WHERE source.value = wanted.value))`,
  ]);
  const { rows } = await sql.execute(
    `SELECT wanted.value AS id FROM json_each(?) wanted WHERE NOT (${[...stored, ...named].join(' OR ')})`,
    [JSON.stringify(ids)],
  );
  return rows.map((row) => String(row.id));
}
