import type { DB } from '@op-engineering/op-sqlite';
import type { SqlExecutor } from '@orot/storage';
import { agentMemoryDatabaseFacade } from './agentMemoryDatabaseFacade';
import type { OverviewProjectionPublication } from './overviewReadContinuity';
import type { OverviewReadOutcome } from '../routes/overview/independentOverviewSnapshot';
import type { ObserveOverviewProtectionRefusal } from './overviewKeychainReadiness';
import type { OpenOverviewReborrow } from './readSecureOverviewProjection';
import {
  observeOverviewSleepProjection,
  type OverviewSleepCommitReceipt,
} from '../routes/overview/overviewSleepCommits';
import { projectOverviewMetricSnapshot } from '../routes/overview/metricLoader';
import { readSelectedOverviewSleepEpisode } from '../routes/overview/selectedOverviewSleepEpisode';
import {
  readSelectedOverviewProjection,
  readOverviewPreferenceProof,
  type SelectedOverviewSnapshot,
} from '../routes/overview/selectedOverviewSnapshot';

type Run = <T>(
  project: (tx: SqlExecutor) => Promise<T>,
  signal: AbortSignal,
  publish: OverviewProjectionPublication<T>,
  protectedChart?: boolean,
  onInitialProtectionDenied?: ObserveOverviewProtectionRefusal,
  reborrow?: OpenOverviewReborrow,
  retryInitialContention?: boolean,
  scope?: { beforeRead?: (owner: DB) => void; current?: () => boolean },
) => Promise<OverviewReadOutcome>;

/** The existing secure runner owns both the canonical full chart and the same
 * isolated Sleep-only reprojection; no model, workout reader or fallback. */
export function createSecureOverviewChartReads(run: Run) {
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
      return run(
        async tx => {
          const snapshot = await readSelectedOverviewProjection(
            tx,
            now,
            mode !== 'ordinary',
          );
          if (!snapshot.selection.includes('sleep')) {
            receipt?.end();
            return snapshot;
          }
          return { ...snapshot, sleepCommits: receipt };
        },
        signal,
        publish,
        true,
        onInitialProtectionDenied,
        reborrow,
        mode === 'initial',
        {
          beforeRead: owner => {
            receipt = observeOverviewSleepProjection(
              agentMemoryDatabaseFacade(owner),
              now,
              signal,
            );
          },
        },
      ).then(
        result => {
          if (result !== 'published') receipt?.end();
          return result;
        },
        error => {
          receipt?.end();
          throw error;
        },
      );
    };
  const readSleepDisplay = (
    now: Date,
    signal: AbortSignal,
    current: () => boolean,
    publish: OverviewProjectionPublication<
      | { metric: SelectedOverviewSnapshot['chart']['metrics']['sleep'] }
      | undefined
    >,
  ) =>
    run(
      async tx => {
        const { selection } = await readOverviewPreferenceProof(tx);
        if (!selection.includes('sleep') || signal.aborted || !current())
          return;
        const { metrics } = await projectOverviewMetricSnapshot(
          tx,
          now,
          ['sleep'],
          undefined,
          'overview-display',
          true,
        );
        return { metric: metrics.sleep };
      },
      signal,
      publish,
      true,
      undefined,
      undefined,
      false,
      { current },
    );
  const readSleepEpisode = (
    now: Date,
    signal: AbortSignal,
    publish: (
      value: Awaited<ReturnType<typeof readSelectedOverviewSleepEpisode>>,
    ) => void,
  ) =>
    run(
      tx => readSelectedOverviewSleepEpisode(tx, now, signal),
      signal,
      publish,
    );

  return { chart, readSleepDisplay, readSleepEpisode };
}
