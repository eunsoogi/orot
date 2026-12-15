import {
  conversationMaterialKind,
  isConversationMaterialKind,
} from './conversationMaterialKind';
import {
  canRetainRemovedMaterialQuestion,
  proveRemovedMaterialQuestion,
  saveRemovedMaterialQuestion,
} from '../storage/removedMaterialQuestion';
import {
  proveRemovedAttachmentArtifact,
  queueExclusiveAttachmentPhotoCleanup,
  readRemovableAttachmentInput,
} from '../storage/removedAttachmentArtifact';
import { removedDerivedResults } from '../healthkit/removedDerivedResults';
import type { SourceDeletionDetails } from '../storage/localDataClearEvents';
import type { SqlDatabase } from '@orot/storage';
import type { GeneratedReportRow } from './types';
import { preserveAuthoredVisitAnswers } from '../storage/preserveAuthoredVisitAnswers';

// Older app versions used this table to hide an item. Overview still honors
// those choices while the material library exposes the original for deletion.
export const conversationCatalogExclusions =
  'generated_conversation_catalog_exclusions';

const exactArtifact = `
  FROM conversation_artifacts a
  JOIN conversation_artifact_sessions s ON s.id=a.session_id AND s.hidden=0
  JOIN conversation_artifact_generation g ON g.singleton=1 AND g.generation=s.generation
  WHERE a.id=? AND a.created_at=?
  AND (${conversationMaterialKind()})=?
  AND NOT EXISTS(SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=a.id)
  AND NOT EXISTS(SELECT 1 FROM conversation_invalid_parents i WHERE i.id=a.id)`;

// Appending a turn does not advance the session version. Bind only a
// comparison's confirmation to the ordered membership and state of this
// conversation, including pending requests and older answers. No message
// body is read into the receipt. Recheck it in both write predicates.
const conversationTurns = `json_array(
  (SELECT json_group_array(json_array(id, created_at, session_version, status, message_id))
   FROM (SELECT r.id, r.created_at, r.session_version, r.status, c.message_id
         FROM conversation_requests r
         LEFT JOIN conversation_completions c ON c.request_id=r.id AND c.session_id=r.session_id
         WHERE r.session_id=s.id ORDER BY r.id)),
  (SELECT json_group_array(json_array(id, created_at, invalid))
   FROM (SELECT m.id, m.created_at,
           EXISTS (SELECT 1 FROM conversation_invalid_parents i WHERE i.id=m.id) AS invalid
         FROM conversation_artifacts m WHERE m.session_id=s.id ORDER BY m.id))
)`;

interface RemovalAuthority {
  readonly current: () => boolean;
  readonly confirmProtected: () => Promise<boolean>;
}

/** Capture only the exact catalog identity and version before presenting confirmation.
 * The callback is single-use and revalidates the same tuple at the write boundary. */
export async function prepareConversationCatalogRemoval(
  database: SqlDatabase,
  row: GeneratedReportRow,
  authority: RemovalAuthority,
  captureCommitted?: (details: SourceDeletionDetails) => void,
): Promise<(() => Promise<boolean>) | undefined> {
  if (
    row.origin !== 'conversation' ||
    !isConversationMaterialKind(row.kind) ||
    row.key !== `conversation:${row.id}` ||
    row.unavailable ||
    !authority.current() ||
    !(await authority.confirmProtected()) ||
    !authority.current()
  )
    return;
  const id = row.id;
  const createdAt = row.createdAt;
  const pattern = row.kind === 'health_pattern';
  const setup = await database.execute(
    `SELECT s.id, s.version, s.generation,
      ${pattern ? conversationTurns : 'NULL'} AS turns ${exactArtifact}`,
    [id, createdAt, row.kind],
  );
  if (!authority.current() || setup.rows.length !== 1) return;
  const lease = setup.rows[0];
  if (
    typeof lease.id !== 'string' ||
    typeof lease.version !== 'number' ||
    typeof lease.generation !== 'number'
  )
    return;
  const { id: sessionId, generation, version } = lease;
  if (
    row.removalVersion !== undefined &&
    row.removalVersion !== JSON.stringify([sessionId, version, generation])
  )
    return;
  const args = [id, createdAt, row.kind, sessionId, version, generation];
  if (pattern) {
    if (typeof lease.turns !== 'string') return;
    args.push(lease.turns);
  }
  const selection = `SELECT a.id ${exactArtifact} AND s.id=? AND s.version=? AND s.generation=?
    ${pattern ? `AND ${conversationTurns}=?` : ''}`;
  const plain = await canRetainRemovedMaterialQuestion(
    database,
    selection,
    args,
  );
  const attachment =
    !plain &&
    Boolean(await readRemovableAttachmentInput(database, selection, args));
  if ((!plain && !attachment) || !authority.current()) return;
  let consumed = false;
  return async () => {
    if (consumed) return false;
    consumed = true;
    if (!authority.current()) return false;
    let deleted = false;
    let details: SourceDeletionDetails | undefined;
    const revoked = new Error('Generated materials removal lost its owner.');
    try {
      await database.transaction(async tx => {
        if (!(await authority.confirmProtected()) || !authority.current())
          return;
        const capture =
          plain && captureCommitted ? removedDerivedResults(tx) : undefined;
        await capture?.beforeWrite();
        deleted = await preserveAuthoredVisitAnswers(tx, async () => {
          if (!authority.current()) return false;
          if (plain) {
            const retained = await saveRemovedMaterialQuestion(
              tx,
              selection,
              args,
            );
            if (!retained) return false;
          } else {
            const validated = await readRemovableAttachmentInput(
              tx,
              selection,
              args,
            );
            if (!validated) return false;
            await queueExclusiveAttachmentPhotoCleanup(tx, id);
          }
          const result = await tx.execute(
            `DELETE FROM conversation_artifacts WHERE id IN (
              ${selection}
            )`,
            args,
          );
          const proved = plain
            ? await proveRemovedMaterialQuestion(
                tx,
                id,
                sessionId,
                generation,
                version,
                createdAt,
              )
            : await proveRemovedAttachmentArtifact(tx, id);
          if (result.rowsAffected !== 1 || !proved || !authority.current())
            throw revoked;
          return true;
        });
        if (deleted && capture) {
          await capture.collect();
          if (capture.artifactIds()?.has(id)) {
            details = {
              scopedDerivedDeletion: {},
              summaryIds: capture.summaryIds(),
              artifactIds: capture.artifactIds(),
            };
          }
        }
        if (!authority.current()) throw revoked;
      });
    } catch (error) {
      if (error !== revoked) throw error;
      return false;
    }
    if (deleted && details) captureCommitted?.(details);
    return deleted;
  };
}
