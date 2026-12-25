import { parseRecord, STORAGE_TABLES } from './contracts';
import type { RecordKind, RecordMap } from './contracts';
import type { SqlExecutor } from './sql';

/** Specialized repositories enforce append-only transcripts and official answer edit/version rules. */
export function assertWritableRecordKind(kind: RecordKind): void {
  if (kind === 'transcript_segment') {
    throw new Error('Transcript revisions must be appended through the transcript repository.');
  }
  if (kind === 'visit_question_record') {
    throw new Error('Official visit records must be saved through their specialized repository.');
  }
}

export function decodeStoredRecord<K extends RecordKind>(kind: K, payload: unknown): RecordMap[K] {
  if (typeof payload !== 'string') throw new Error('A stored record is invalid.');
  try {
    return parseRecord(kind, JSON.parse(payload) as unknown);
  } catch {
    throw new Error('A stored record is invalid.');
  }
}

function values<K extends RecordKind>(kind: K, input: RecordMap[K]) {
  const record = parseRecord(kind, input);
  return {
    record,
    table: STORAGE_TABLES[kind].table,
    parameters: [
      record.id,
      record.effectiveAt ?? null,
      record.recordedAt ?? null,
      record.ingestedAt,
      JSON.stringify(record),
    ],
  };
}

export async function readStoredRecord<K extends RecordKind>(
  executor: SqlExecutor,
  kind: K,
  id: string,
): Promise<RecordMap[K] | null> {
  const result = await executor.execute(
    'SELECT payload_json FROM ' + STORAGE_TABLES[kind].table + ' WHERE id = ? LIMIT 1',
    [id],
  );
  return result.rows.length === 0 ? null : decodeStoredRecord(kind, result.rows[0].payload_json);
}

/** Batch-load existing rows for a bounded page in one transaction-local read. */
export async function readStoredRecordsByIds<K extends RecordKind>(
  executor: SqlExecutor,
  kind: K,
  ids: readonly string[],
): Promise<Map<string, RecordMap[K]>> {
  const unique = [...new Set(ids)];
  const found = new Map<string, RecordMap[K]>();
  if (unique.length === 0) return found;
  const result = await executor.execute(
    `SELECT existing.payload_json FROM json_each(?) incoming
      CROSS JOIN ${STORAGE_TABLES[kind].table} existing WHERE existing.id = incoming.value`,
    [JSON.stringify(unique)],
  );
  for (const row of result.rows) {
    const decoded = decodeStoredRecord(kind, row.payload_json);
    found.set(decoded.id, decoded);
  }
  return found;
}

export async function listStoredRecords<K extends RecordKind>(
  executor: SqlExecutor,
  kind: K,
): Promise<RecordMap[K][]> {
  const result = await executor.execute(
    'SELECT payload_json FROM ' + STORAGE_TABLES[kind].table + ' ORDER BY id',
  );
  return result.rows.map((row) => decodeStoredRecord(kind, row.payload_json));
}

/** Display reads that must not fail on another row an older build wrote:
 * the records that parse, and the raw JSON (or undefined) of those that do
 * not, so the caller decides whether one of them is its own. */
export async function listReadableStoredRecords<K extends RecordKind>(
  executor: SqlExecutor,
  kind: K,
): Promise<{ records: RecordMap[K][]; unreadable: unknown[] }> {
  const result = await executor.execute(
    'SELECT payload_json FROM ' + STORAGE_TABLES[kind].table + ' ORDER BY id',
  );
  const records: RecordMap[K][] = [];
  const unreadable: unknown[] = [];
  for (const row of result.rows) {
    try {
      records.push(decodeStoredRecord(kind, row.payload_json));
    } catch {
      try {
        unreadable.push(JSON.parse(String(row.payload_json)) as unknown);
      } catch {
        unreadable.push(undefined);
      }
    }
  }
  return { records, unreadable };
}

export async function insertStoredRecord<K extends RecordKind>(
  executor: SqlExecutor,
  kind: K,
  input: RecordMap[K],
): Promise<void> {
  const { table, parameters } = values(kind, input);
  await executor.execute(
    'INSERT INTO ' +
      table +
      ' (id, effective_at, recorded_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
    parameters,
  );
}

/** One statement, because SQLite prepares the triggers for each. A known ID fails all of it. */
export async function insertStoredRecords<K extends RecordKind>(
  executor: SqlExecutor,
  kind: K,
  records: readonly RecordMap[K][],
): Promise<void> {
  await executor.execute(
    `INSERT INTO ${STORAGE_TABLES[kind].table} (id, effective_at, recorded_at, ingested_at, payload_json)
     SELECT ${[0, 1, 2, 3, 4].map((at) => `json_extract(value, '$[${at}]')`).join()} FROM json_each(?) ORDER BY key`,
    [JSON.stringify(records.map((record) => values(kind, record).parameters))],
  );
}

/** Use the transaction-local original ID predicate for new anchored pages.
 * Inserting without an UPSERT makes a missed conflict fail
 * the containing transaction rather than overwrite an existing record. */
export function insertAbsentHealthObservations(
  executor: SqlExecutor,
  records: readonly RecordMap['health_observation'][],
  beforeInsert: () => Promise<unknown>,
): Promise<boolean> {
  return insertAbsentHealthRecords(executor, 'health_observation', records, beforeInsert);
}

/** First-time dose events use the same transaction-local absence proof and row validation. */
export function insertAbsentDoseEvents(
  executor: SqlExecutor,
  records: readonly RecordMap['dose_event'][],
  beforeInsert: () => Promise<unknown>,
): Promise<boolean> {
  return insertAbsentHealthRecords(executor, 'dose_event', records, beforeInsert);
}

async function insertAbsentHealthRecords<K extends 'health_observation' | 'dose_event'>(
  executor: SqlExecutor,
  kind: K,
  records: readonly RecordMap[K][],
  beforeInsert: () => Promise<unknown>,
): Promise<boolean> {
  if (records.length < 2) return false;
  const rows = records.map((record) => values(kind, record));
  const ids = new Set(rows.map((row) => row.record.id));
  if (ids.size !== records.length) return false;
  const table = STORAGE_TABLES[kind].table;
  const existing = await executor.execute(
    `SELECT 1 FROM json_each(?) incoming
      CROSS JOIN ${table} existing WHERE existing.id = incoming.value LIMIT 1`,
    [JSON.stringify([...ids])],
  );
  if (existing.rows.length > 0) return false;
  await beforeInsert();
  // Bind ordinary observation pages directly to avoid escaping and re-parsing
  // each payload in a second JSON envelope. Only omit an absent recordedAt.
  // Larger pages (including 500 samples) still use one atomic JSON statement.
  const direct =
    kind === 'health_observation' &&
    rows.length * 4 <= 999 &&
    rows.every(({ record }) => record.recordedAt == null);
  const insert = `INSERT INTO ${table} (id, effective_at, recorded_at, ingested_at, payload_json)`;
  const inserted = direct
    ? await executor.execute(
        insert + ' VALUES ' + rows.map(() => '(?, ?, NULL, ?, ?)').join(', '),
        rows.flatMap(({ parameters: [id, effective, , ingested, payload] }) => [
          id,
          effective,
          ingested,
          payload,
        ]),
      )
    : await executor.execute(
        `${insert}
         SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'),
                json_extract(value, '$[2]'), json_extract(value, '$[3]'),
                json_extract(value, '$[4]') FROM json_each(?)`,
        [JSON.stringify(rows.map((row) => row.parameters))],
      );
  if (inserted.rowsAffected !== rows.length)
    throw new Error('The HealthKit page did not insert every absent observation.');
  return true;
}

export async function updateStoredRecord<K extends RecordKind>(
  executor: SqlExecutor,
  kind: K,
  input: RecordMap[K],
): Promise<boolean> {
  const { table, record } = values(kind, input);
  const result = await executor.execute(
    'UPDATE ' +
      table +
      ' SET effective_at = ?, recorded_at = ?, ingested_at = ?, payload_json = ? WHERE id = ?',
    [
      record.effectiveAt ?? null,
      record.recordedAt ?? null,
      record.ingestedAt,
      JSON.stringify(record),
      record.id,
    ],
  );
  return (result.rowsAffected ?? 0) > 0;
}

export async function upsertStoredRecord<K extends RecordKind>(
  executor: SqlExecutor,
  kind: K,
  input: RecordMap[K],
): Promise<void> {
  const { table, parameters } = values(kind, input);
  await executor.execute(
    'INSERT INTO ' +
      table +
      ' (id, effective_at, recorded_at, ingested_at, payload_json) ' +
      'VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET ' +
      'effective_at = excluded.effective_at, recorded_at = excluded.recorded_at, ' +
      'ingested_at = excluded.ingested_at, payload_json = excluded.payload_json',
    parameters,
  );
}

export async function deleteStoredRecord(
  executor: SqlExecutor,
  kind: RecordKind,
  id: string,
): Promise<boolean> {
  const result = await executor.execute(
    'DELETE FROM ' + STORAGE_TABLES[kind].table + ' WHERE id = ?',
    [id],
  );
  return (result.rowsAffected ?? 0) > 0;
}
