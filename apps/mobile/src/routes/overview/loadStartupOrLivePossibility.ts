import { loadOverviewPossibilityFollowingWriters } from './readOverviewPossibilitySelection';
import type { StartupReportHandoff } from './startupReportHandoff';

type Input = Parameters<typeof loadOverviewPossibilityFollowingWriters>[0];

/** Adopt only the same original that the live query would select, bound to
 * the active session and database owner rather than a per-write proof. */
export async function loadStartupOrLivePossibility({
  startup,
  ...input
}: Input & { startup?: StartupReportHandoff }) {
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
    input.publish(
      original && {
        ...original,
        possibilityOriginalCurrent: () =>
          current() && overviewContinuity.owns(database),
      },
    );
    return;
  }
  // #3260: the hook's retire ignores a read that a newer one replaced.
  if (!current()) return input.retire();
  await loadOverviewPossibilityFollowingWriters(input);
}
