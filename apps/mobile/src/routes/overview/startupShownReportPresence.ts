import type { SqlDatabase } from '@orot/storage';
import type { LocalSourceDeletionOrigin } from '../../storage/localDataClearEvents';

// A deleted source record removes every artifact that cites it (see
// conversationRecordGuards), and the saved report readers skip deleted or
// invalidated artifacts. So a displayed report survived a source deletion
// exactly when its artifact row is still selectable.
const present = `SELECT COUNT(*) AS n FROM conversation_artifacts a
  WHERE a.id = ?
  AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = a.id)
  AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents x WHERE x.id = a.id)`;

/** Decide whether a committed source deletion touched the displayed startup
 * reports with one identity query per shown artifact, never a body read.
 * A deletion without record IDs (report, visit question or symptom removal)
 * or a failed query counts as a change, so the preview reads again. */
export function startupShownReportPresence(
  database: SqlDatabase,
  current: () => boolean,
) {
  const shown = new Set<string>();
  let unknown = false;
  let settled = false;
  return {
    /** The startup reads finished; until then a deletion may race them. */
    settle() {
      settled = true;
    },
    /** A displayed artifact whose identity is not known always re-reads. */
    show(artifactId: string | undefined) {
      if (artifactId) shown.add(artifactId);
      else unknown = true;
    },
    async affects(
      origin: LocalSourceDeletionOrigin,
      ids: ReadonlySet<string> | undefined,
    ) {
      if (origin !== 'healthkit' || !ids || unknown || !settled) return true;
      if (!shown.size || !current()) return false;
      for (const id of shown) {
        const { rows } = await database.execute(present, [id]);
        if (Number(rows[0]?.n) !== 1) return true;
      }
      return false;
    },
  };
}
