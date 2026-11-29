import {
  consumeOwnedSentPhotoStage,
  type SentPhotoStageIntent,
} from './ownedSentPhotoStageRecovery';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  isDirectPhotoReplyText,
  type DirectPhotoReply,
} from './conversationDirectPhotoReplies';

/** Ordinary SQLCipher may be backed up. Persist no image or photo-derived digest, size, or path. */
export type SentPhotoReceipt = Readonly<{
  fileId: string;
}>;

export type SentPhotoLease = Readonly<{
  sessionId: string;
  version: number;
  generation: number;
}>;

/** A future native owner must prove this is an exclusive, backup-excluded
 * staged file. Its rollback must be bound to that stage, not a reusable path. */
export type StagedSentPhoto = Readonly<{
  receipt: SentPhotoReceipt;
  discard(): Promise<void>;
}>;

const replyIdPattern = /^photo-reply:[0-9a-f]{32}$/;
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const exactSession = `SELECT s.id FROM conversation_artifact_sessions s
 JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
 WHERE s.id = ? AND s.version = ? AND s.generation = ? AND s.hidden = 0
 AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions m WHERE m.id = s.id)`;
const exactReply = `NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = p.id)
 AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents i WHERE i.id = p.id)`;

function readReceipt(row: Record<string, unknown> | undefined) {
  if (!row) return;
  const { file_id: fileId } = row;
  if (typeof fileId === 'string' && uuidPattern.test(fileId)) return { fileId };
}

/** Deliberately not wired into the app's schema bootstrap or existing writer. */
export async function setupOwnedSentPhotoReceipts(tx: SqlExecutor) {
  await tx.execute(`CREATE TABLE IF NOT EXISTS conversation_direct_photo_media (
    reply_id TEXT PRIMARY KEY NOT NULL, file_id TEXT UNIQUE NOT NULL
  )`);
  await tx.execute(`CREATE TABLE IF NOT EXISTS conversation_direct_photo_media_cleanup (
    file_id TEXT PRIMARY KEY NOT NULL
  )`);
  // The existing session/turn removal triggers delete the owning reply, even
  // with foreign_keys disabled. A durable cleanup receipt survives that DELETE.
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS conversation_owned_sent_photo_removed
    AFTER DELETE ON conversation_direct_photo_replies BEGIN
      INSERT INTO conversation_direct_photo_media_cleanup (file_id)
        SELECT file_id FROM conversation_direct_photo_media WHERE reply_id = OLD.id;
      DELETE FROM conversation_direct_photo_media WHERE reply_id = OLD.id;
    END`);
}

const leaseArguments = (lease: SentPhotoLease) => [
  lease.sessionId,
  lease.version,
  lease.generation,
];

async function exactReceipt(
  tx: SqlExecutor,
  lease: SentPhotoLease,
  replyId: string,
) {
  const { rows } = await tx.execute(
    `SELECT a.file_id FROM conversation_direct_photo_replies p
     JOIN (${exactSession}) s ON s.id = p.session_id
     JOIN conversation_direct_photo_media a ON a.reply_id = p.id
     WHERE p.id = ? AND ${exactReply}`,
    [...leaseArguments(lease), replyId],
  );
  return rows.length === 1 ? readReceipt(rows[0]) : undefined;
}

function sameReceipt(
  expected: SentPhotoReceipt,
  found: SentPhotoReceipt | undefined,
) {
  return expected.fileId === found?.fileId;
}

/** Insert both rows in the same transaction; existing marker-only replies
 * cannot acquire a receipt. A retired write rolls back only its own stage. */
async function commitOwnedSentPhoto(
  database: SqlDatabase,
  lease: SentPhotoLease,
  reply: DirectPhotoReply,
  receipt: SentPhotoReceipt,
  current: () => boolean,
  reservation?: {
    readonly intent: SentPhotoStageIntent;
    readonly now: () => number;
  },
  unreservedDiscard?: () => Promise<void>,
): Promise<boolean> {
  const exactLease = { ...lease };
  const exactReplyValue = { ...reply };
  const intent = reservation ? { ...reservation.intent } : undefined;
  const timeCurrent = () => {
    if (!intent || !reservation) return true;
    const currentMs = reservation.now();
    return (
      Number.isSafeInteger(currentMs) &&
      currentMs >= 0 &&
      currentMs < intent.expiresAtMs
    );
  };
  let committed = false;
  try {
    const { fileId } = receipt;
    if (
      !current() ||
      !timeCurrent() ||
      !replyIdPattern.test(exactReplyValue.id) ||
      !isDirectPhotoReplyText(exactReplyValue.text) ||
      !Number.isFinite(Date.parse(exactReplyValue.createdAt)) ||
      new Date(exactReplyValue.createdAt).toISOString() !==
        exactReplyValue.createdAt ||
      !readReceipt({ file_id: fileId })
    )
      return false;
    await database.transaction(async tx => {
      if (!current()) return;
      const inserted = await tx.execute(
        `INSERT OR IGNORE INTO conversation_direct_photo_replies (id, session_id, created_at, reply_text)
         SELECT ?, s.id, ?, ? FROM (${exactSession}) s
         WHERE NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = ?)
         AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents i WHERE i.id = ?)`,
        [
          exactReplyValue.id,
          exactReplyValue.createdAt,
          exactReplyValue.text,
          ...leaseArguments(exactLease),
          exactReplyValue.id,
          exactReplyValue.id,
        ],
      );
      if (inserted.rowsAffected !== 1) return;
      if (!current() || !timeCurrent()) throw new Error('Photo write retired.');
      if (
        intent &&
        reservation &&
        !(await consumeOwnedSentPhotoStage(
          tx,
          exactLease,
          intent,
          fileId,
          exactReplyValue.id,
          reservation.now(),
        ))
      )
        throw new Error('Photo stage reservation unavailable.');
      await tx.execute(
        `INSERT INTO conversation_direct_photo_media(reply_id, file_id)
         SELECT ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM conversation_direct_photo_media_cleanup q WHERE q.file_id = ?)`,
        [exactReplyValue.id, fileId, fileId],
      );
      if (
        !sameReceipt(
          { fileId },
          await exactReceipt(tx, exactLease, exactReplyValue.id),
        ) ||
        !current() ||
        !timeCurrent()
      )
        throw new Error('Photo write retired.');
      // The native COMMIT is synchronous: no ownership gap after the final check.
      tx.commit();
      committed = true;
    });
    return committed;
  } catch {
    return committed;
  } finally {
    if (!committed) await unreservedDiscard?.();
  }
}

/** Legacy dormant storage proof; the native reservation workflow must not use this. */
export const commitNewOwnedSentPhoto = (
  database: SqlDatabase,
  lease: SentPhotoLease,
  reply: DirectPhotoReply,
  staged: StagedSentPhoto,
  current: () => boolean,
) =>
  commitOwnedSentPhoto(
    database,
    lease,
    reply,
    staged.receipt,
    current,
    undefined,
    () => staged.discard(),
  );

/** Adopt the exact reserved stage. Rejection is not physical delete authority:
 * a replay or uncertain commit may refer to bytes already owned by the winner. */
export const adoptReservedOwnedSentPhoto = (
  database: SqlDatabase,
  lease: SentPhotoLease,
  reply: DirectPhotoReply,
  staged: Pick<StagedSentPhoto, 'receipt'>,
  intent: SentPhotoStageIntent,
  now: () => number,
  current: () => boolean,
) =>
  commitOwnedSentPhoto(database, lease, reply, staged.receipt, current, {
    intent,
    now,
  });

/** For an already authorized visible row only. Re-prove the exact receipt
 * after the file read; a retired stage, changed route, or deletion cannot publish.
 * The native reader must independently prove the immutable file, bounded bytes,
 * digest, data protection, and backup exclusion inside its private compartment. */
export async function readOwnedSentPhoto<T>(
  database: SqlDatabase,
  lease: SentPhotoLease,
  replyId: string,
  current: () => boolean,
  readProtectedFile: (receipt: SentPhotoReceipt) => Promise<T | undefined>,
): Promise<T | undefined> {
  try {
    if (!replyIdPattern.test(replyId) || !current()) return;
    const receipt = await exactReceipt(database, lease, replyId);
    if (!receipt || !current()) return;
    const image = await readProtectedFile(receipt);
    if (image === undefined || !current()) return;
    const fresh = await exactReceipt(database, lease, replyId);
    if (current() && sameReceipt(receipt, fresh)) return image;
  } catch {
    // A missing or locked local file never falls back to Photos or the provider.
  }
}
