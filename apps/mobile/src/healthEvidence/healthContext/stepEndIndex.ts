import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { addIndexToSchema } from '../../storage/addedIndexSchemaCookie';
import { canonicalRetentionPreparation } from '../../storage/canonicalRetentionSchema';
import { observationsThrough } from './healthContextCoveringIndexes';
import { stepEndIndexName, stepEndIndexSql } from './stepEndIndexSql';

/** Rows that one piece reads, so that a waiting read runs between two pieces. */
const pieceRows = 500;

/** The step rows `r` for a read that asks which steps ended after a moment,
 * however long ago they started. Until the index exists, `undefined`. */
export const stepRowsByEnd = (executor: SqlExecutor) =>
  observationsThrough(executor, stepEndIndexName);

/** Create the index once, after the first display. SQLite must read every
 * stored observation for it while everything else waits. Most of that time
 * goes to the disk, so read the rows in pieces first. An interrupted creation
 * leaves nothing behind and starts again at the next foreground or start. */
export async function ensureStepEndIndex(
  database: SqlDatabase,
  active: () => boolean,
) {
  if (await stepRowsByEnd(database)) return;
  const { rows } = await database.execute(
    'SELECT max(rowid) AS last FROM health_observations',
  );
  for (let row = 0; row < Number(rows[0]?.last ?? 0); row += pieceRows) {
    if (!active()) return;
    await database.execute(
      'SELECT sum(length(payload_json)) FROM health_observations WHERE rowid > ? AND rowid <= ?',
      [row, row + pieceRows],
    );
  }
  let undo = () => {};
  try {
    await database.transaction(async tx => {
      if (active() && !(await stepRowsByEnd(tx)))
        undo = await addIndexToSchema(tx, stepEndIndexName, stepEndIndexSql);
    });
  } catch (error) {
    undo();
    throw error;
  }
  await canonicalRetentionPreparation(database);
}
