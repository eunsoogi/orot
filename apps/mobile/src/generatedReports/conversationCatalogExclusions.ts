import type { SqlDatabase } from '@orot/storage';
import type { GeneratedReportRow } from './types';
import { preserveAuthoredVisitAnswers } from '../storage/preserveAuthoredVisitAnswers';

// Older app versions used this table to hide an item. Overview still honors
// those choices while the material library exposes the original for deletion.
export const conversationCatalogExclusions =
  'generated_conversation_catalog_exclusions';

const possibilityReceipt = (alias: string) =>
  `(json_type(${alias}.result_json,'$.possibilityOriginal') IS NOT NULL
    OR json_type(${alias}.result_json,'$.possibilityOverviewOriginal') IS NOT NULL)`;

// This catalog material is the persistent answer itself. Use the archive's
// deletion triggers to revoke its dependents and fence replay of the same ID.
// An answer without a report receipt is an older build's report only when its
// session has no earlier receipted report. After one, it is a typed turn that
// inherited the report's entry, an ordinary reply that is shown, not deleted,
// in the conversation only.
export const conversationCatalogArtifactPredicate = `
  json_valid(a.result_json) AND json_extract(a.result_json,'$.status')='complete'
  AND json_extract(a.result_json,'$.entryIntent')='possibilities'
  AND json_type(a.result_json,'$.healthSummary') IS NULL
  AND json_type(a.result_json,'$.dailyReport') IS NULL
  AND json_type(a.result_json,'$.visitQuestions') IS NULL
  AND (${possibilityReceipt('a')} OR NOT EXISTS (
    SELECT 1 FROM conversation_artifacts p
    WHERE p.session_id=a.session_id AND p.created_at<a.created_at
      AND json_valid(p.result_json)
      AND json_extract(p.result_json,'$.entryIntent')='possibilities'
      AND ${possibilityReceipt('p')}))`;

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
  const args = [id, createdAt, lease.id, lease.version, lease.generation];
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
          const result = await tx.execute(
            `DELETE FROM conversation_artifacts WHERE id IN (
              SELECT a.id ${exactArtifact} AND s.id=? AND s.version=? AND s.generation=?
            )`,
            args,
          );
          return result.rowsAffected === 1;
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
