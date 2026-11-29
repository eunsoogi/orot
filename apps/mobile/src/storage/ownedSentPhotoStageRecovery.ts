import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { SentPhotoLease } from './ownedSentPhotoReceipt';

export type SentPhotoStageIntent = Readonly<{
  fileId: string;
  replyId: string;
  writerEpoch: string;
  expiresAtMs: number;
}>;

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const reply = /^photo-reply:[0-9a-f]{32}$/;
const maximumStageAgeMs = 15 * 60 * 1000;

/** Dormant companion schema. The future protected native writer must allocate
 * its immutable UUID before opening the exclusive file and await this receipt. */
export async function setupOwnedSentPhotoStageRecovery(tx: SqlExecutor) {
  await tx.execute(`CREATE TABLE IF NOT EXISTS conversation_owned_photo_stage_intents (
    file_id TEXT PRIMARY KEY NOT NULL, reply_id TEXT UNIQUE NOT NULL, writer_epoch TEXT NOT NULL,
    expires_at_ms INTEGER NOT NULL, session_id TEXT NOT NULL,
    session_version INTEGER NOT NULL, generation INTEGER NOT NULL
  )`);
  await tx.execute(`CREATE INDEX IF NOT EXISTS conversation_owned_photo_stage_expiry
    ON conversation_owned_photo_stage_intents(writer_epoch, expires_at_ms, file_id)`);
}

/** An intent never makes bytes readable. Insert only for a live exact owner,
 * with no reply or reused file ID, before the first native filesystem write. */
export async function reserveOwnedSentPhotoStage(
  database: SqlDatabase,
  lease: SentPhotoLease,
  intent: SentPhotoStageIntent,
  nowMs: number,
  current: () => boolean,
): Promise<boolean> {
  const { fileId, replyId, writerEpoch, expiresAtMs } = intent;
  const { sessionId, version, generation } = lease;
  if (
    !uuid.test(fileId) ||
    !uuid.test(writerEpoch) ||
    !reply.test(replyId) ||
    !Number.isSafeInteger(nowMs) ||
    !Number.isSafeInteger(expiresAtMs) ||
    nowMs < 0 ||
    expiresAtMs <= nowMs ||
    expiresAtMs - nowMs > maximumStageAgeMs ||
    !current()
  )
    return false;
  let inserted = false;
  try {
    await database.transaction(async tx => {
      if (!current()) return;
      const result = await tx.execute(
        `INSERT OR IGNORE INTO conversation_owned_photo_stage_intents
           (file_id, reply_id, writer_epoch, expires_at_ms, session_id, session_version, generation)
         SELECT ?, ?, ?, ?, s.id, s.version, s.generation
         FROM conversation_artifact_sessions s
         JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
         WHERE s.id = ? AND s.version = ? AND s.generation = ? AND s.hidden = 0
           AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions m WHERE m.id = s.id)
           AND NOT EXISTS (SELECT 1 FROM conversation_direct_photo_replies p WHERE p.id = ?)
           AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = ?)
           AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents i WHERE i.id = ?)
           AND NOT EXISTS (SELECT 1 FROM conversation_direct_photo_media a WHERE a.file_id = ?)
           AND NOT EXISTS (SELECT 1 FROM conversation_direct_photo_media_cleanup q WHERE q.file_id = ?)`,
        [
          fileId,
          replyId,
          writerEpoch,
          expiresAtMs,
          sessionId,
          version,
          generation,
          replyId,
          replyId,
          replyId,
          fileId,
          fileId,
        ],
      );
      if (result.rowsAffected !== 1) return;
      if (!current()) throw new Error('Photo stage ownership retired.');
      tx.commit();
      inserted = true;
    });
  } catch {
    // No path or image input is stored or included in a recovery error.
  }
  return inserted;
}

/** Move at most one expired orphan into the existing exact unlink queue.
 * Time is only a filter: the caller must prove the original native writer is
 * permanently retired. Live adopted media always wins and is never swept. */
export async function queueOneExpiredOwnedPhotoStage(
  database: SqlDatabase,
  permit: Readonly<{ writerEpoch: string; current(): boolean }>,
  nowMs: number,
): Promise<boolean> {
  const writerEpoch = permit.writerEpoch;
  if (
    !uuid.test(writerEpoch) ||
    !Number.isSafeInteger(nowMs) ||
    nowMs < 0 ||
    !permit.current()
  )
    return false;
  let queued = false;
  try {
    await database.transaction(async tx => {
      if (!permit.current()) return;
      const selected = await tx.execute(
        `SELECT i.file_id FROM conversation_owned_photo_stage_intents i
         WHERE i.writer_epoch = ? AND i.expires_at_ms <= ?
           AND NOT EXISTS (SELECT 1 FROM conversation_direct_photo_media a WHERE a.file_id = i.file_id)
         ORDER BY i.expires_at_ms, i.file_id LIMIT 1`,
        [writerEpoch, nowMs],
      );
      const fileId = selected.rows[0]?.file_id;
      if (typeof fileId !== 'string' || !uuid.test(fileId) || !permit.current())
        return;
      // The existing receipt writer already refuses every quarantined file ID.
      await tx.execute(
        'INSERT OR IGNORE INTO conversation_direct_photo_media_cleanup (file_id) VALUES (?)',
        [fileId],
      );
      await tx.execute(
        'DELETE FROM conversation_owned_photo_stage_intents WHERE file_id = ? AND writer_epoch = ?',
        [fileId, writerEpoch],
      );
      if (!permit.current())
        throw new Error('Photo recovery ownership retired.');
      tx.commit();
      queued = true;
    });
  } catch {
    // Rollback leaves the same durable intent available for a later exact retry.
  }
  return queued;
}

/** Only a still-current native retirement of this reservation can move its
 * persisted intent to cleanup. Uncertain settlement is never delete authority:
 * adoption removes the intent and protects the winning file in the same write. */
export async function quarantineRetiredOwnedPhotoStage(
  database: SqlDatabase,
  retirement: Readonly<{
    lease: SentPhotoLease;
    intent: SentPhotoStageIntent;
    isCurrent(): boolean;
  }>,
): Promise<boolean> {
  const { intent, lease } = retirement;
  const fileId = intent.fileId;
  const scope = [
    fileId,
    intent.replyId,
    intent.writerEpoch,
    intent.expiresAtMs,
    lease.sessionId,
    lease.version,
    lease.generation,
  ];
  const owner = `file_id = ? AND reply_id = ? AND writer_epoch = ?
    AND expires_at_ms = ? AND session_id = ? AND session_version = ? AND generation = ?`;
  let queued = false;
  try {
    if (retirement.isCurrent() !== true) return false;
    await database.transaction(async tx => {
      if (retirement.isCurrent() !== true) return;
      const inserted = await tx.execute(
        `INSERT INTO conversation_direct_photo_media_cleanup (file_id)
         SELECT i.file_id FROM conversation_owned_photo_stage_intents i WHERE ${owner}
           AND NOT EXISTS (SELECT 1 FROM conversation_direct_photo_media a WHERE a.file_id = i.file_id)
           AND NOT EXISTS (SELECT 1 FROM conversation_direct_photo_media_cleanup q WHERE q.file_id = i.file_id)`,
        scope,
      );
      if (inserted.rowsAffected !== 1) return;
      const removed = await tx.execute(
        `DELETE FROM conversation_owned_photo_stage_intents WHERE ${owner}`,
        scope,
      );
      if (removed.rowsAffected !== 1 || retirement.isCurrent() !== true)
        throw new Error('Photo stage retirement changed.');
      tx.commit();
      queued = true;
    });
  } catch {
    // No native delete outside durable, exact quarantine; unknown remains pending.
  }
  return queued;
}

/** Consume only the staged native UUID under the exact originally reserved lease.
 * The caller owns the surrounding write transaction and must roll back on false. */
export async function consumeOwnedSentPhotoStage(
  tx: SqlExecutor,
  lease: SentPhotoLease,
  intent: SentPhotoStageIntent,
  fileId: string,
  replyId: string,
  nowMs: number,
): Promise<boolean> {
  if (
    intent.fileId !== fileId ||
    intent.replyId !== replyId ||
    !Number.isSafeInteger(nowMs) ||
    nowMs < 0 ||
    nowMs >= intent.expiresAtMs
  )
    return false;
  const result = await tx.execute(
    `DELETE FROM conversation_owned_photo_stage_intents
     WHERE file_id = ? AND reply_id = ? AND writer_epoch = ? AND expires_at_ms = ?
       AND expires_at_ms > ? AND session_id = ? AND session_version = ? AND generation = ?
       AND NOT EXISTS (SELECT 1 FROM conversation_direct_photo_media_cleanup q WHERE q.file_id = ?)`,
    [
      fileId,
      replyId,
      intent.writerEpoch,
      intent.expiresAtMs,
      nowMs,
      lease.sessionId,
      lease.version,
      lease.generation,
      fileId,
    ],
  );
  return result.rowsAffected === 1;
}
