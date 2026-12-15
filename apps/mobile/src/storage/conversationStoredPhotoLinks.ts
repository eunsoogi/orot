import {
  localQueryTimestampKeyExpression,
  parseLocalQueryWindow,
  type LocalQueryWindow,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import {
  dateKey,
  dayFormatter,
} from '../healthEvidence/healthContext/calendarDate';
import { ownedDirectPhotoSession } from './conversationDirectPhotoReplies';
import { conversationPhotoUndoRevision } from './conversationPhotoUndoProtection';

export const storedPhotoReplyID = /^photo-reply:[0-9a-f]{32}$/;
const notDeleted = `NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = p.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents d WHERE d.id = p.id)`;
export type PhotoPeriod = Omit<LocalQueryWindow, 'limit'> & {
  readonly timeZone: string;
};

/** A legacy receipt identifies a submission, but never authorizes file access.
 * Only the direct owner's lease can address an existing protected bundle. */
export type ConversationPhotoSubmission = Readonly<{
  date: string;
  submittedAt: string;
  photoCount?: number;
  direct?: {
    readonly reply: string;
    readonly lease: { readonly id: string; readonly version: number };
  };
}>;

/** Check the clock and owner before grouping. Multiple requests can own one
 * legacy source, so keep only its earliest eligible time. A direct submission
 * has a unique reply id. Never project questions, captions, replies or OCR. */
export async function readConversationPhotoSubmissions(
  tx: SqlExecutor,
  period: PhotoPeriod,
) {
  const { fromKey, toKey } = parseLocalQueryWindow(period);
  const formatter = dayFormatter(period.timeZone);
  const at = localQueryTimestampKeyExpression('p.attached_at');
  const { rows } = await tx.execute(
    `SELECT MIN(p.attached_at) AS attached_at, p.photo_count,
        CASE WHEN p.direct THEN p.id END AS reply,
        CASE WHEN p.direct THEN s.id END AS owner, s.version
     FROM (
       SELECT id, session_id, NULL AS version, submitted_at AS attached_at, photo_count,
              id AS attachment_id, 1 AS direct
       FROM conversation_direct_photo_replies
       WHERE submitted_at IS NOT NULL AND id GLOB 'photo-reply:*'
         AND length(id) = 44 AND substr(id, 13) NOT GLOB '*[^0-9a-f]*'
       UNION ALL
       SELECT r.id, r.session_id, r.session_version, r.created_at, 1, x.source_id, 0
       FROM conversation_request_sources x JOIN conversation_requests r ON r.id = x.request_id
       WHERE r.status IN ('active', 'interrupted', 'completed')
         AND x.source_id GLOB '????????-????-????-????-????????????'
         AND length(replace(x.source_id, '-', '')) = 32
         AND x.source_id NOT GLOB '*[^0-9a-f-]*'
         AND NOT EXISTS (SELECT 1 FROM conversation_request_removed_sources d WHERE d.id = x.source_id)
         AND NOT EXISTS (SELECT 1 FROM conversation_session_photo_cleanup d WHERE d.source_id = x.source_id)
     ) p
     JOIN conversation_artifact_sessions s ON s.id = p.session_id AND s.hidden = 0
       AND (p.direct OR s.version = p.version)
       AND typeof(s.version) = 'integer' AND s.version BETWEEN 0 AND 9007199254740991
       AND length(trim(s.id)) > 0 AND length(s.id) <= 200
     JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
     WHERE ${notDeleted}
       AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions d WHERE d.id = s.id)
       AND p.attached_at = strftime('%Y-%m-%dT%H:%M:%fZ', julianday(p.attached_at))
       AND (${at}) >= ? AND (${at}) < ?
     GROUP BY p.attachment_id
     ORDER BY MIN(p.attached_at), p.attachment_id`,
    [fromKey, toKey],
  );
  const groups: ConversationPhotoSubmission[] = [];
  for (const row of rows) {
    const submitted = String(row.attached_at);
    const instant = Date.parse(submitted);
    if (
      !Number.isFinite(instant) ||
      new Date(instant).toISOString() !== submitted
    )
      continue;
    const date = dateKey(formatter, instant);
    if (row.reply === null) {
      groups.push({ date, submittedAt: submitted, photoCount: 1 });
      continue;
    }
    if (
      typeof row.reply !== 'string' ||
      !storedPhotoReplyID.test(row.reply) ||
      typeof row.owner !== 'string' ||
      typeof row.version !== 'number'
    )
      continue;
    groups.push({
      date,
      submittedAt: submitted,
      photoCount:
        typeof row.photo_count === 'number' &&
        [1, 2, 3].includes(row.photo_count)
          ? row.photo_count
          : undefined,
      direct: {
        reply: row.reply,
        lease: { id: row.owner, version: row.version },
      },
    });
  }
  return groups;
}

/** Count only the groups supplied by the caller. Unknown historical sizes
 * change the unit for that entire subset, never for unrelated used images. */
export function summarizeConversationPhotos(
  groups: readonly ConversationPhotoSubmission[],
) {
  const unknownSize = groups.some(group => group.photoCount === undefined);
  return {
    count: unknownSize
      ? groups.length
      : groups.reduce((n, group) => n + group.photoCount!, 0),
    unit: unknownSize ? ('attachments' as const) : ('photos' as const),
    attachmentDates: [...new Set(groups.map(group => group.date))],
  };
}

export async function readConversationPhotoPresence(
  tx: SqlExecutor,
  period: PhotoPeriod,
) {
  return summarizeConversationPhotos(
    await readConversationPhotoSubmissions(tx, period),
  );
}

export function createConversationStoredPhotoLinks(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  return {
    async conversationPhotoPresence(period: PhotoPeriod) {
      await ensure();
      const result = await readConversationPhotoPresence(database, period);
      await ensure();
      return result;
    },
    async ownsStoredPhotoReply(
      sessionId: string,
      version: number,
      reply: string,
    ) {
      if (!storedPhotoReplyID.test(reply)) return false;
      await ensure();
      const { rows } = await database.execute(
        `SELECT p.id FROM conversation_direct_photo_replies p
         JOIN (${ownedDirectPhotoSession}) s ON s.id = p.session_id
         WHERE p.id = ? AND ${notDeleted}`,
        [sessionId, version, reply],
      );
      return rows.length === 1 && rows[0]?.id === reply;
    },
    async listStoredPhotoReplies() {
      await ensure();
      // A durable hidden row still owns its file after process-local Undo is
      // gone. This inventory cannot authorize reading a hidden attachment.
      for (;;) {
        const revision = conversationPhotoUndoRevision();
        const { rows } = await database.execute(
          `SELECT p.id, p.session_id, s.hidden, s.version FROM conversation_direct_photo_replies p
         JOIN conversation_artifact_sessions s ON s.id = p.session_id
         JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
         WHERE ${notDeleted}
         AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions d WHERE d.id = s.id)`,
        );
        if (revision !== conversationPhotoUndoRevision()) continue;
        return rows.flatMap(({ id, hidden }) =>
          typeof id === 'string' &&
          storedPhotoReplyID.test(id) &&
          (hidden === 0 || hidden === 1)
            ? [id]
            : [],
        );
      }
    },
  };
}
