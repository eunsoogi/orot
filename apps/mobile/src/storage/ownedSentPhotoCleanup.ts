import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { SentPhotoReceipt } from './ownedSentPhotoReceipt';

const fileIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const retiredReceipt = `SELECT q.file_id
  FROM conversation_direct_photo_media_cleanup q
  WHERE NOT EXISTS (
    SELECT 1 FROM conversation_direct_photo_media m WHERE m.file_id = q.file_id
  )`;

/** Dormant worker for one durable deletion-only receipt. The protected native
 * owner must accept only that file ID, recheck availability at unlink, and
 * acknowledge missing files idempotently. No file enumeration or read. */
export async function cleanupNextOwnedSentPhoto(
  database: SqlDatabase,
  current: () => boolean,
  removeProtectedFile: (
    receipt: SentPhotoReceipt,
    current: () => boolean,
  ) => Promise<boolean>,
): Promise<boolean> {
  try {
    if (!current()) return false;
    const selected = await database.execute(
      `${retiredReceipt} ORDER BY q.file_id LIMIT 1`,
    );
    const fileId = selected.rows[0]?.file_id;
    if (typeof fileId !== 'string' || !fileIdPattern.test(fileId)) return false;
    const pending = async (executor: SqlExecutor) =>
      (await executor.execute(`${retiredReceipt} AND q.file_id = ?`, [fileId]))
        .rows[0]?.file_id === fileId;
    // The receipt cannot authorize adoption into a live SQL row. Do not hold
    // the database writer open across the native unlink.
    if (
      !(await pending(database)) ||
      !current() ||
      !(await removeProtectedFile({ fileId }, current)) ||
      !current()
    )
      return false;
    let consumed = false;
    await database.transaction(async tx => {
      if (!current() || !(await pending(tx)) || !current()) return;
      const result = await tx.execute(
        'DELETE FROM conversation_direct_photo_media_cleanup WHERE file_id = ?',
        [fileId],
      );
      if (!current()) throw new Error('Photo cleanup ownership retired.');
      if (result.rowsAffected === 1) {
        tx.commit();
        consumed = true;
      }
    });
    return consumed;
  } catch {
    // Locked/unavailable leaves the durable receipt for an explicit later retry.
    return false;
  }
}
