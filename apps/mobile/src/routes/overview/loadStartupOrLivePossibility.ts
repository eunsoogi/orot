import {
  savedReportIdentity,
  rememberSavedReport,
} from '../../storage/savedReportIdentity';
import { loadOverviewPossibilityFollowingWriters } from './readOverviewPossibilitySelection';
import type { StartupReportHandoff } from './startupReportHandoff';

type Input = Parameters<typeof loadOverviewPossibilityFollowingWriters>[0];

/** Adopt only the same original that the live query would select, bound to
 * the active session and database owner rather than a per-write proof. */
export async function loadStartupOrLivePossibility({
  startup,
  prepareDatabase,
  ...input
}: Input & {
  startup?: StartupReportHandoff;
  prepareDatabase?: (database: Input['database']) => Promise<void>;
}) {
  const { database, activeLease, current, stamp, overviewContinuity } = input;
  const original = startup?.possibility;
  const matches =
    !stamp ||
    (startup?.possibilityStamp?.artifactId === stamp.artifactId &&
      startup.possibilityStamp.createdAt === stamp.createdAt);
  // Adopt the startup result only when nothing was written since it was
  // read and the same database and session still own it; otherwise read.
  if (
    startup &&
    original !== undefined &&
    matches &&
    overviewContinuity?.owns(database) &&
    startup.matchesOwner(database, activeLease) &&
    current()
  ) {
    // The adopted report's artifact decides which deletions can remove it.
    if (original && startup.possibilityArtifactId)
      input.observeShown?.(activeLease.id, startup.possibilityArtifactId);
    const adopted = original && {
      ...original,
      possibilityOriginalCurrent: () =>
        current() && overviewContinuity.owns(database),
    };
    const identity = original && savedReportIdentity(original);
    if (adopted && identity && identity.database === database)
      rememberSavedReport(adopted, identity);
    input.publish(adopted);
    return;
  }
  // #3260: the hook's retire ignores a read that a newer one replaced.
  if (!current()) return input.retire();
  // The exact startup original has already been read on this owner. Only a
  // new SQL read needs archive setup; a setup failure must not replace that
  // proven handoff or be treated as permission to display stale content.
  if (prepareDatabase) await prepareDatabase(database);
  if (!current() || !input.isCurrentDatabase(database)) return input.retire();
  await loadOverviewPossibilityFollowingWriters(input);
}
