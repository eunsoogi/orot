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
import type { SqlDatabase } from '@orot/storage';
import type { GeneratedReportRow } from './types';
import { preserveAuthoredVisitAnswers } from '../storage/preserveAuthoredVisitAnswers';

// Older app versions used this table to hide an item. Overview still honors
// those choices while the material library exposes the original for deletion.
export const conversationCatalogExclusions =
  'generated_conversation_catalog_exclusions';

// This catalog material is the persistent answer itself. Use the archive's
// deletion triggers to revoke its dependents and fence replay of the same ID.
export const conversationCatalogArtifactPredicate = `
  json_valid(a.result_json) AND json_extract(a.result_json,'$.status')='complete'
  AND json_extract(a.result_json,'$.entryIntent')='possibilities'
  AND json_type(a.result_json,'$.healthSummary') IS NULL
  AND json_type(a.result_json,'$.dailyReport') IS NULL
  AND json_type(a.result_json,'$.visitQuestions') IS NULL`;

const exactArtifact = `
  FROM conversation_artifacts a
  JOIN conversation_artifact_sessions s ON s.id=a.session_id AND s.hidden=0
  JOIN conversation_artifact_generation g ON g.singleton=1 AND g.generation=s.generation
  WHERE a.id=? AND a.created_at=?
  AND (${conversationCatalogArtifactPredicate})
  AND NOT EXISTS(SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=a.id)
  AND NOT EXISTS(SELECT 1 FROM conversation_invalid_parents i WHERE i.id=a.id)`;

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
): Promise<(() => Promise<boolean>) | undefined> {
  if (
    row.origin !== 'conversation' ||
    row.kind !== 'possibilities' ||
    row.key !== `conversation:${row.id}` ||
    row.unavailable ||
    !authority.current() ||
    !(await authority.confirmProtected()) ||
    !authority.current()
  )
    return;
  const id = row.id;
  const createdAt = row.createdAt;
  const setup = await database.execute(
    `SELECT s.id, s.version, s.generation ${exactArtifact}`,
    [id, createdAt],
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
  const args = [id, createdAt, sessionId, version, generation];
  const selection = `SELECT a.id ${exactArtifact} AND s.id=? AND s.version=? AND s.generation=?`;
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
    const revoked = new Error('Generated materials removal lost its owner.');
    try {
      await database.transaction(async tx => {
        if (!(await authority.confirmProtected()) || !authority.current())
          return;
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
        if (!authority.current()) throw revoked;
      });
    } catch (error) {
      if (error !== revoked) throw error;
      return false;
    }
    return deleted;
  };
}
