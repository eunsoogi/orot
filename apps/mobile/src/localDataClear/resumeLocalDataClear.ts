import type { SqlDatabase } from '@orot/storage';
import { readClearReceipts } from './clearMarker';
import { notePendingAllFiles } from './localDataClearActivity';

/** Runs once when the database opens, before anything else may use it. A clear
 * that the app could not finish is finished here. */
export async function resumeLocalDataClear(database: SqlDatabase) {
  const { unfinished } = await readClearReceipts(database);
  if (!unfinished) {
    notePendingAllFiles(false);
    return;
  }
  const { finishLocalDataClear } =
    require('./finishLocalDataClear') as typeof import('./finishLocalDataClear');
  await finishLocalDataClear(database);
}
