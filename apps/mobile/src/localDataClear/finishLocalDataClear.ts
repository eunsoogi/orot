import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { getNativeRecordingModule } from '../recording/recordingNativeModule';
import { exclusiveDatabaseSection } from '../storage/exclusiveDatabaseSection';
import { notePendingAllFiles } from './localDataClearActivity';
import {
  readUnfinishedClear,
  writeUnfinishedClear,
  type UnfinishedClear,
} from './clearMarker';

/** Removes the person's files and returns the paths that could not be removed. */
export type RemoveLocalDataFiles = (
  paths: 'all' | readonly string[],
) => Promise<readonly string[]>;

const removeNativeFiles: RemoveLocalDataFiles = async paths => {
  const remove = getNativeRecordingModule()?.removeLocalDataFiles;
  if (!remove) throw new Error('Local file removal is unavailable.');
  return remove(paths === 'all' ? null : paths);
};

/** Rewrites the database file and empties its log, so no deleted page stays
 * on disk. Nothing else may use the connection while this runs. */
async function compact(sql: SqlExecutor) {
  await sql.execute('VACUUM');
  const { rows } = await sql.execute('PRAGMA wal_checkpoint(TRUNCATE)');
  // Column `busy` is 1 when another connection kept the log from emptying.
  if (Number(rows[0]?.busy ?? 0) !== 0)
    throw new Error('The database log is in use.');
}

/**
 * Finishes what a committed clear left outside its transaction, and returns
 * whether anything is still left. The clear calls it right after its commit.
 * Opening the database calls it before any screen or model can read, so an
 * app that closed in between ends in the same state.
 *
 * Once the marker is durably narrowed from `all`, a failed marker update
 * leaves the earlier work owed rather than blocking the database. Until then
 * nothing may be saved, because the next attempt would delete it.
 */
export async function finishLocalDataClear(
  database: SqlDatabase,
  removeFiles: RemoveLocalDataFiles = removeNativeFiles,
): Promise<boolean> {
  const unfinished = await readUnfinishedClear(database);
  if (!unfinished) {
    notePendingAllFiles(false);
    return false;
  }
  let allPending = unfinished.files === 'all';
  notePendingAllFiles(allPending);
  // Never admit new records against an on-disk 'all' marker. A write may
  // have committed even when its answer is lost; prove the narrowing if needed.
  const remember = async (next: UnfinishedClear | undefined) => {
    try {
      await writeUnfinishedClear(database, next);
      allPending = next?.files === 'all';
      notePendingAllFiles(allPending);
      return true;
    } catch (error) {
      if (allPending) {
        const durable = await readUnfinishedClear(database).catch(
          () => unfinished,
        );
        if (durable?.files === 'all') throw error;
        allPending = false;
        notePendingAllFiles(false);
      }
      return false;
    }
  };
  let { files } = unfinished;
  let compacted = !unfinished.compact;
  let { notices } = unfinished;
  if (notices.length) {
    const { cancelClearedNotices } =
      require('./cancelClearedNotices') as typeof import('./cancelClearedNotices');
    // Before the files, so a file error cannot keep a reminder.
    notices = await cancelClearedNotices(
      notices,
      files === 'all' ? undefined : database,
    );
  }
  if (files === 'all') {
    const { forgetDeviceReceipts } =
      require('./forgetDeviceReceipts') as typeof import('./forgetDeviceReceipts');
    await forgetDeviceReceipts();
    files = await removeFiles('all');
  } else if (files.length) {
    const before = files;
    files = await removeFiles(before).catch(() => before);
    if (files.length < before.length) compacted = false;
  }
  if (!compacted) {
    // Written before the rewrite, which also drops the paths removed here.
    if (!(await remember({ files, compact: true, notices }))) return true;
    try {
      const section = exclusiveDatabaseSection(database);
      await (section ? section(compact) : compact(database));
      compacted = true;
    } catch {
      // The marker keeps the rewrite for the next start.
    }
  }
  const left = files.length || notices.length || !compacted;
  const recorded = await remember(
    left ? { files, compact: !compacted, notices } : undefined,
  );
  return Boolean(left) || !recorded;
}
