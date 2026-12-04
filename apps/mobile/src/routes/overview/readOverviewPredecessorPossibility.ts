import type { SqlDatabase } from '@orot/storage';
import { conversationCatalogArtifactPredicate } from '../../generatedReports/conversationCatalogExclusions';
import { readLatestOwnedPossibility } from '../../generatedReports/readLatestOwnedPossibility';
import type { SelectedPossibilityAdmission } from '../../generatedReports/selectedPossibilityAdmission';
import { createConversationDisplayPredecessorReader } from '../../storage/conversationDisplayPredecessor';

/** Only the existing local display edge can name a previous conversation.
 * A model/session rollover is not permission to search all saved reports.
 *
 * Unrelated committed writes (another conversation's tool events, imports)
 * do not retire this display read. Each statement reads committed state, and
 * the edge itself is removed by triggers when the predecessor is hidden,
 * deleted, replaced or edited; visibility events then make callers re-read. */
export async function readOverviewPredecessorPossibility(
  database: SqlDatabase,
  active: Readonly<{ id: string; version: number }>,
  signal: AbortSignal,
  admission: SelectedPossibilityAdmission,
  observeShown?: (sessionId: string, artifactId: string) => void,
) {
  const current = () =>
    !signal.aborted && admission.isCurrentDatabase(database);
  if (!current()) return null;
  const { rows } = await database.execute(
    'SELECT generation FROM conversation_artifact_generation WHERE singleton = 1',
  );
  const generation = rows[0]?.generation;
  if (typeof generation !== 'number' || !current()) return null;
  const edge = createConversationDisplayPredecessorReader(
    database,
    // The current report read already opened the shared store. Missing
    // predecessor schema is ordinary absence; this display path never creates it.
    async () => {},
    candidate => candidate === database && current(),
    { followWrites: false },
  );
  const owner = { ...active, generation };
  const previous = await edge(owner, signal);
  if (!previous || !current()) return null;
  // A current saved possibility with an older or incompatible body isn't
  // absence: do not silently substitute a different report for it.
  const saved = await database.execute(
    `SELECT 1 FROM conversation_artifacts a
       WHERE a.session_id = ? AND (${conversationCatalogArtifactPredicate})
       AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = a.id)
       LIMIT 1`,
    [active.id],
  );
  if (saved.rows.length || !current()) return null;
  const detail = await readLatestOwnedPossibility(
    database,
    previous,
    signal,
    admission,
    undefined,
    (_raw, stamp) => observeShown?.(previous.id, stamp.artifactId),
    'overview',
  );
  if (!detail) return null;
  // Owner-only check (database and session selection), not a re-read.
  if (!current() || detail.possibilityOriginalCurrent?.() !== true)
    throw new Error('The previous report owner was retired.');
  // This is a display predecessor, not a citation selection or a tool owner.
  return {
    paragraphs: detail.paragraphs,
    conversationPossibility: detail.conversationPossibility,
    possibilityOriginalCurrent: detail.possibilityOriginalCurrent,
  };
}
