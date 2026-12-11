import type { SqlDatabase } from '@orot/storage';
import { readLatestOwnedPossibility } from '../../generatedReports/readLatestOwnedPossibility';
import type { SelectedPossibilityAdmission } from '../../generatedReports/selectedPossibilityAdmission';

/** At a Glance shows the latest saved possibility whichever model's
 * conversation saved it (#3150). A report from another (usually an earlier
 * model's) conversation is read as committed through the same display read,
 * with no re-validation.
 *
 * It is display-only: not a citation selection or a tool owner, so its
 * source chips stay with the conversation that owns it. Hiding or deleting
 * that conversation, or the report, still removes it: visibility and
 * deletion events make callers read again. */
export async function readOverviewEarlierSessionPossibility(
  database: SqlDatabase,
  owner: Readonly<{ id: string; version: number }>,
  signal: AbortSignal,
  admission: SelectedPossibilityAdmission,
  observeShown?: (sessionId: string, artifactId: string) => void,
) {
  const current = () =>
    !signal.aborted && admission.isCurrentDatabase(database);
  if (!current()) return null;
  const detail = await readLatestOwnedPossibility(
    database,
    owner,
    signal,
    admission,
    undefined,
    (_raw, stamp) => observeShown?.(owner.id, stamp.artifactId),
    'overview',
  );
  if (!detail) return null;
  // Owner-only check (database and session selection), not a re-read.
  if (!current() || detail.possibilityOriginalCurrent?.() !== true)
    throw new Error('The earlier report owner was retired.');
  return {
    paragraphs: detail.paragraphs,
    savedReportCreatedAt: detail.savedReportCreatedAt,
    conversationPossibility: detail.conversationPossibility,
    possibilityOriginalCurrent: detail.possibilityOriginalCurrent,
  };
}
