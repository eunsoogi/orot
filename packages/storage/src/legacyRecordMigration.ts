import { isRecordKind, parseRecord, STORAGE_TABLES } from './contracts';
import type { RecordKind, RecordMap } from './contracts';
import type { SqlExecutor } from './sql';

/** The pre-version-one store kept every record in one `records` table. These
 * helpers move those rows into the per-kind tables during the first migration. */
export async function hasLegacyTable(transaction: SqlExecutor): Promise<boolean> {
  const result = await transaction.execute(
    "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'records' LIMIT 1",
  );
  return result.rows.length > 0;
}

async function insertLegacyRecord<K extends RecordKind>(
  transaction: SqlExecutor,
  kind: K,
  record: RecordMap[K],
): Promise<void> {
  const parsed = parseRecord(kind, record);
  await transaction.execute(
    'INSERT INTO ' +
      STORAGE_TABLES[kind].table +
      ' (id, effective_at, recorded_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
    [
      parsed.id,
      parsed.effectiveAt ?? null,
      parsed.recordedAt ?? null,
      parsed.ingestedAt,
      JSON.stringify(parsed),
    ],
  );
}
export async function migrateLegacyRows(transaction: SqlExecutor): Promise<void> {
  const legacy = await transaction.execute('SELECT record_type, payload_json FROM records');
  for (const row of legacy.rows) {
    if (typeof row.record_type !== 'string' || !isRecordKind(row.record_type)) {
      throw new Error('The earlier database schema contains an unsupported record type.');
    }
    if (typeof row.payload_json !== 'string') {
      throw new Error('The earlier database schema contains an invalid record.');
    }
    let payload: unknown;
    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      throw new Error('The earlier database schema contains an invalid record.');
    }
    await insertLegacyRecord(transaction, row.record_type, parseRecord(row.record_type, payload));
  }
}
