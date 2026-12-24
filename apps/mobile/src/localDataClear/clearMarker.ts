import {
  CALENDAR_IMPORT_OFF_CHECKPOINT,
  LOCAL_DATA_CLEAR_CHECKPOINT,
  type SqlExecutor,
} from '@orot/storage';
import { noteCalendarImport } from '../calendar/calendarImportSwitch';

/** What a committed clear still has to finish outside its transaction. */
export type UnfinishedClear = {
  /** `all` is valid only until the clear that wrote it ends: files saved
   * afterwards must never match it. Later only exact leftover paths remain. */
  readonly files: 'all' | readonly string[];
  /** The database file may still hold deleted pages. */
  readonly compact: boolean;
  /** Notifications that iOS may still show. Only their kind is noted, nothing
   * that says which visit or conversation it was. */
  readonly notices: readonly ClearedNotice[];
};

export type ClearedNotice = 'visit' | 'reply';
export const clearedNotices: readonly ClearedNotice[] = ['visit', 'reply'];

export const everythingUnfinished: UnfinishedClear = {
  files: 'all',
  compact: true,
  notices: clearedNotices,
};

const table = 'healthkit_sync_checkpoints';

function parse(value: unknown): UnfinishedClear {
  try {
    const { files, compact, notices } = JSON.parse(
      String(value),
    ) as UnfinishedClear;
    if (
      files === 'all' ||
      (Array.isArray(files) && files.every(path => typeof path === 'string'))
    )
      return {
        files,
        compact: compact !== false,
        // Cancelling once more is harmless; leaving one out is not.
        notices: Array.isArray(notices)
          ? clearedNotices.filter(notice => notices.includes(notice))
          : clearedNotices,
      };
  } catch {
    // Handled below.
  }
  // An unreadable list must not turn into permission to delete newer files.
  return { files: [], compact: true, notices: clearedNotices };
}

/** What an earlier clear left behind, in one read by primary key: an ordinary
 * start costs nothing more. */
export async function readClearReceipts(sql: SqlExecutor) {
  const { rows } = await sql.execute(
    `SELECT checkpoint_key FROM ${table} WHERE checkpoint_key IN (?, ?)`,
    [LOCAL_DATA_CLEAR_CHECKPOINT, CALENDAR_IMPORT_OFF_CHECKPOINT],
  );
  const keys = new Set(rows.map(row => row.checkpoint_key));
  noteCalendarImport(keys.has(CALENDAR_IMPORT_OFF_CHECKPOINT));
  return { unfinished: keys.has(LOCAL_DATA_CLEAR_CHECKPOINT) };
}

export async function readUnfinishedClear(
  sql: SqlExecutor,
): Promise<UnfinishedClear | undefined> {
  const { rows } = await sql.execute(
    `SELECT value FROM ${table} WHERE checkpoint_key = ? LIMIT 1`,
    [LOCAL_DATA_CLEAR_CHECKPOINT],
  );
  return rows.length ? parse(rows[0]?.value) : undefined;
}

export async function writeUnfinishedClear(
  sql: SqlExecutor,
  unfinished: UnfinishedClear | undefined,
) {
  if (!unfinished)
    return sql.execute(`DELETE FROM ${table} WHERE checkpoint_key = ?`, [
      LOCAL_DATA_CLEAR_CHECKPOINT,
    ]);
  return sql.execute(
    `INSERT INTO ${table} (checkpoint_key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(checkpoint_key) DO UPDATE SET value = excluded.value`,
    [LOCAL_DATA_CLEAR_CHECKPOINT, JSON.stringify(unfinished), ''],
  );
}
