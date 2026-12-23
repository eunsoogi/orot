import { compareTimestamps, type HealthObservation } from '@orot/domain';
import { parseRecord, type SqlExecutor } from '@orot/storage';
import { currentEvidenceCondition } from '../evidenceCandidateScope';
import { readSelectedEvidenceRows } from '../readSelectedEvidenceRows';
import { workInTurns } from '../workInTurns';

/** Read exactly the selected records. One that is missing, unreadable or
 * refused by `accept` leaves no partial set. `column` adds one computed
 * column to the row that `accept` receives. */
export async function readSelectedObservationRecords(
  tx: SqlExecutor,
  ids: readonly string[],
  signal: AbortSignal,
  accept: (record: HealthObservation, row: Record<string, unknown>) => boolean,
  column?: string,
  purpose: 'local-source' | 'pattern' = 'pattern',
): Promise<ReadonlyMap<string, HealthObservation> | undefined> {
  const { rows } = await readSelectedEvidenceRows(
    tx,
    `SELECT r.id, r.effective_at, r.payload_json${
      column ? `, ${column}` : ''
    } FROM health_observations r
     JOIN json_each(?) member ON member.value = r.id
     WHERE ${currentEvidenceCondition('health_observation')}
       ${purpose === 'pattern' ? 'AND length(CAST(r.payload_json AS BLOB)) <= 16384' : ''}
     ORDER BY r.id`,
    [JSON.stringify(ids)],
    signal,
  );
  if (signal.aborted || rows.length !== ids.length) return;
  const expected = new Set(ids);
  const records = new Map<string, HealthObservation>();
  const complete = await workInTurns(
    rows,
    () => !signal.aborted,
    row => {
      if (
        typeof row.id !== 'string' ||
        !expected.delete(row.id) ||
        typeof row.effective_at !== 'string' ||
        typeof row.payload_json !== 'string'
      )
        return false;
      const record = parseRecord(
        'health_observation',
        JSON.parse(row.payload_json),
      );
      if (
        record.id !== row.id ||
        compareTimestamps(record.effectiveAt, row.effective_at) !== 0 ||
        !accept(record, row)
      )
        return false;
      records.set(record.id, record);
    },
  );
  return complete ? records : undefined;
}

export function readSelectedPatternRecords(
  tx: SqlExecutor,
  ids: readonly string[],
  signal: AbortSignal,
  accept: Parameters<typeof readSelectedObservationRecords>[3],
  column?: string,
) {
  return readSelectedObservationRecords(tx, ids, signal, accept, column);
}
