import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { AnswerReads } from '../aiFeatures/integration/answerReads';
import { readHealthContextGeneration } from '../healthEvidence/healthContext/generation';
import { recordGone, tablesIn } from './deletableRecords';
import { deletions, periodRecordDeleted } from './recentDeletions';

const read =
  "(SELECT json_extract(value, '$[0]') AS kind, json_extract(value, '$[1]') AS id FROM json_each(?)) read";

/** The one check of what an answer read: whether one of these records, or a
 * record in one of these periods, was deleted since. An edit, an addition and
 * the deletion of anything else do not count. The caller decides about
 * `unknown`: a deletion that may concern a period and was not seen.
 *
 * Storage knows only that a row was deleted. An Apple Health sync that replaces
 * a sample with a new one deletes the old row as well, and all of its deletions
 * pass `writer.delete` in commitHealthKitChanges. */
export async function readRecordsDeleted(
  tx: SqlExecutor,
  { records, periods }: AnswerReads,
  requestId?: string,
): Promise<boolean | 'unknown'> {
  const present = await tablesIn(tx);
  if (records.length) {
    const { rows } = await tx.execute(
      `SELECT 1 FROM ${read} WHERE ${recordGone(present)} LIMIT 1`,
      [JSON.stringify(records)],
    );
    if (rows.length) return true;
  }
  if (!periods.length) return false;
  const { deletionGeneration: now } = await readHealthContextGeneration(tx);
  if (periods.every(({ deletionGeneration }) => deletionGeneration === now))
    return false;
  return present.has(deletions)
    ? periodRecordDeleted(tx, periods, now, requestId)
    : 'unknown';
}

export type HoldRecords = (
  reads: AnswerReads,
) => Promise<() => Promise<boolean>>;

/** The same check for what is stored now: a running answer goes on after an
 * earlier deletion. */
export async function holdRecords(
  database: SqlDatabase,
  { records, periods }: AnswerReads,
): ReturnType<HoldRecords> {
  const { rows } = await database.execute(
    `SELECT kind, id FROM ${read} WHERE NOT ${recordGone(await tablesIn(database))}`,
    [JSON.stringify(records)],
  );
  const { deletionGeneration } = periods.length
    ? await readHealthContextGeneration(database)
    : { deletionGeneration: 0 };
  const held = {
    records: rows.map(({ kind, id }) => [String(kind), String(id)] as const),
    periods: periods.map(period => ({ ...period, deletionGeneration })),
  };
  return async () => (await readRecordsDeleted(database, held)) !== false;
}
