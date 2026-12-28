import type { SqlExecutor } from './sql';
import { rebuildTables } from './tableRebuild';

/** Preserve all existing integrity rules while allowing unknown clinical times in imported sources. */
export async function migrateSourceTimes(transaction: SqlExecutor): Promise<void> {
  const tables = ['source_records', 'evidence_spans'];
  const schemas = await Promise.all(
    tables.map((table) => transaction.execute(`PRAGMA table_info(${table})`)),
  );
  if (
    schemas.some((result) =>
      ['effective_at', 'recorded_at'].some(
        (name) =>
          !result.rows.some((row) => row.name === name && (row.notnull === 0 || row.notnull === 1)),
      ),
    )
  )
    throw new Error('Source timestamp schema is unavailable.');
  if (
    schemas.every((result) =>
      result.rows
        .filter((row) => row.name === 'effective_at' || row.name === 'recorded_at')
        .every((row) => Number(row.notnull) === 0),
    )
  )
    return;
  await rebuildTables(
    transaction,
    tables.map((table) => ({
      table,
      definition:
        'id TEXT PRIMARY KEY NOT NULL, effective_at TEXT, recorded_at TEXT, ingested_at TEXT NOT NULL, payload_json TEXT NOT NULL CHECK (json_valid(payload_json))',
      columns: ['id', 'effective_at', 'recorded_at', 'ingested_at', 'payload_json'],
    })),
    '_v15',
  );
}
