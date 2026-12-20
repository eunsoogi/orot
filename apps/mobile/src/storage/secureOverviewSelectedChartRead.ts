import {
  observeOverviewPointCommits,
  type OverviewPointCommitReceipt,
} from '../routes/overview/overviewPointCommits';
import type { DB } from '@op-engineering/op-sqlite';
import type { SqlExecutor } from '@orot/storage';
import { agentMemoryDatabaseFacade } from './agentMemoryDatabaseFacade';
import type { OverviewReadOutcome } from '../routes/overview/independentOverviewSnapshot';
import type { ObserveOverviewProtectionRefusal } from './overviewKeychainReadiness';
import type { OpenOverviewReborrow } from './readSecureOverviewProjection';
import {
  observeOverviewSleepProjection,
  type OverviewSleepCommitReceipt,
} from '../routes/overview/overviewSleepCommits';
import type { OverviewProjectionPublication } from './overviewReadContinuity';
import {
  readSelectedOverviewProjection,
  type SelectedOverviewSnapshot,
} from '../routes/overview/selectedOverviewSnapshot';

export type RunSecureOverviewChart = <T>(
  project: (tx: SqlExecutor) => Promise<T>,
  signal: AbortSignal,
  publish: OverviewProjectionPublication<T>,
  protectedChart?: boolean,
  onInitialProtectionDenied?: ObserveOverviewProtectionRefusal,
  reborrow?: OpenOverviewReborrow,
  retryInitialContention?: boolean,
  scope?: { beforeRead?: (owner: DB) => void; current?: () => boolean },
) => Promise<OverviewReadOutcome>;

/** Own the full selected snapshot and its commit observers across the protected
 * read, handing them off only when the runner publishes that snapshot. */
export function createSecureOverviewSelectedChartRead(
  run: RunSecureOverviewChart,
) {
  const chart =
    (mode: 'ordinary' | 'initial' | 'committed') =>
    (
      now: Date,
      signal: AbortSignal,
      publish: OverviewProjectionPublication<SelectedOverviewSnapshot>,
      onInitialProtectionDenied?: ObserveOverviewProtectionRefusal,
      reborrow?: OpenOverviewReborrow,
    ) => {
      let receipt: OverviewSleepCommitReceipt | undefined;
      let pointCommits: OverviewPointCommitReceipt | undefined;
      return run(
        async tx => {
          const snapshot = await readSelectedOverviewProjection(
            tx,
            now,
            mode !== 'ordinary',
          );
          if (
            !snapshot.selection.some(
              key =>
                key === 'bodyMass' ||
                key === 'bloodPressure' ||
                key === 'steps',
            )
          ) {
            pointCommits?.end();
            pointCommits = undefined;
          }
          if (!snapshot.selection.includes('sleep')) {
            receipt?.end();
            return { ...snapshot, pointCommits };
          }
          return { ...snapshot, sleepCommits: receipt, pointCommits };
        },
        signal,
        publish,
        true,
        onInitialProtectionDenied,
        reborrow,
        mode === 'initial',
        {
          beforeRead: owner => {
            pointCommits?.end();
            pointCommits = observeOverviewPointCommits(
              agentMemoryDatabaseFacade(owner),
              now,
              signal,
            );
            receipt = observeOverviewSleepProjection(
              agentMemoryDatabaseFacade(owner),
              now,
              signal,
            );
          },
        },
      ).then(
        result => {
          if (result !== 'published') {
            receipt?.end();
            pointCommits?.end();
          }
          return result;
        },
        error => {
          receipt?.end();
          pointCommits?.end();
          throw error;
        },
      );
    };
  return chart;
}
