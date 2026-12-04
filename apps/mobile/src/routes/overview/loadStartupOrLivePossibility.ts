import { holdOverviewSavedReportContinuity } from '../../generatedReports/overviewSavedReportContinuity';
import { loadOverviewPossibilityFollowingWriters } from './readOverviewPossibilitySelection';
import type { StartupReportHandoff } from './startupReportHandoff';

type Input = Parameters<typeof loadOverviewPossibilityFollowingWriters>[0];

/** Adopt only the same original that the live query would select. Replace the
 * preview-only liveness guard with the canonical scene and SQL owner. */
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
  if (startup && original !== undefined && matches && overviewContinuity) {
    let transferred = false;
    const proof = holdOverviewSavedReportContinuity({
      database,
      scene: overviewContinuity.scene,
      signal: input.signal,
      owns: () => overviewContinuity.owns(database),
      retire: reason => {
        if (!transferred) return;
        if (reason === 'writer' && current()) {
          input.waiting();
          loadOverviewPossibilityFollowingWriters(input).catch(input.retire);
        } else input.retire();
      },
    });
    try {
      if (
        proof &&
        (await startup.admits(
          database,
          activeLease,
          overviewContinuity.scene,
          current,
        )) &&
        (original === null ||
          original.possibilityOriginalCurrent?.() === true) &&
        (await proof.admit()) &&
        current() &&
        startup.current()
      ) {
        transferred = true;
        overviewContinuity.retained(proof);
        input.publish(
          original && {
            ...original,
            possibilityOriginalCurrent: proof.isRetained,
          },
        );
        return;
      }
    } finally {
      if (!transferred) proof?.dispose();
    }
  }
  if (current()) await loadOverviewPossibilityFollowingWriters(input);
}
