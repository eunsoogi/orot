import type { SqlExecutor } from '@orot/storage';
import type { AnswerReads } from '../aiFeatures/integration/answerReads';
import { readHealthContextGeneration } from '../healthEvidence/healthContext/generation';
import { recordGone, tablesIn } from './deletableRecords';
import { deletions, periodRecordDeleted } from './recentDeletions';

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
      `SELECT 1 FROM (SELECT json_extract(value, '$[0]') AS kind, json_extract(value, '$[1]') AS id FROM json_each(?)) read
        WHERE ${recordGone(present)} LIMIT 1`,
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

/** Whether something that these reads name was deleted after it was read, also
 * when nobody can tell. What an earlier start of the app had settled counts as
 * checked. */
export type WereDeleted = (reads: AnswerReads) => Promise<boolean>;
export const wereDeleted =
  (tx: SqlExecutor): WereDeleted =>
  async reads =>
    (await readRecordsDeleted(tx, reads, '')) !== false;
