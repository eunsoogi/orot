import {
  observeOverviewPointCommits,
  type OverviewPointCommitReceipt,
} from '../routes/overview/overviewPointCommits';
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
import {
  captureDefaultOverviewClock,
  type OverviewClockWitness,
} from '../routes/overview/overviewDefaultClockWitness';
import { captureOverviewWorkoutClock } from '../routes/overview/overviewWorkoutClock';
import { captureBodyMassClock } from '../routes/overview/overviewBodyMassClock';
import { projectOverviewMetricSnapshot } from '../routes/overview/metricLoader';
import { readOverviewBloodPressureFacet } from '../routes/overview/readOverviewBloodPressureFacet';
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
  const readSleepDisplay = (
    now: Date,
    signal: AbortSignal,
    current: () => boolean,
    publish: OverviewProjectionPublication<
      | {
          metric: SelectedOverviewSnapshot['chart']['metrics']['sleep'];
          clock?: OverviewClockWitness;
        }
      | undefined
    >,
    expectedSelection?: string | null,
  ) =>
    run(
      async tx => {
        const { selection, witness } = await readOverviewPreferenceProof(tx);
        if (
          (expectedSelection !== undefined && witness !== expectedSelection) ||
          !selection.includes('sleep') ||
          signal.aborted ||
          !current()
        )
          return;
        const { metrics } = await projectOverviewMetricSnapshot(
          tx,
          now,
          ['sleep'],
          undefined,
          'overview-display',
          'sleep',
        );
        const clock = selection.includes('heartRate')
          ? undefined
          : await captureDefaultOverviewClock(tx, now, selection);
        return { metric: metrics.sleep, ...(clock ? { clock } : {}) };
      },
      signal,
      publish,
      true,
      undefined,
      undefined,
      false,
      { current },
    );
  const readQuantityDisplay =
    (metric: 'bodyMass' | 'workouts') =>
    (
      now: Date,
      signal: AbortSignal,
      current: () => boolean,
      expectedSelection: string | null,
      publish: OverviewProjectionPublication<
        | {
            metric: SelectedOverviewSnapshot['chart']['metrics']['bodyMass'];
            next?: number | undefined;
          }
        | undefined
      >,
    ) =>
      run(
        async tx => {
          const { selection, witness } = await readOverviewPreferenceProof(tx);
          if (
            !current() ||
            signal.aborted ||
            witness !== expectedSelection ||
            !selection.includes(metric)
          )
            return;
          const { metrics } = await projectOverviewMetricSnapshot(
            tx,
            now,
            [metric],
            undefined,
            'overview-display',
            metric,
          );
          const midnight = new Date(now);
          midnight.setHours(24, 0, 0, 0);
          return {
            metric: metrics[metric],
            next: await (
              metric === 'bodyMass'
                ? captureBodyMassClock
                : captureOverviewWorkoutClock
            )(tx, now, midnight),
          };
        },
        signal,
        publish,
        true,
        undefined,
        undefined,
        false,
        { current },
      );
  const readBloodPressureDisplay = (
    now: Date,
    signal: AbortSignal,
    current: () => boolean,
    expectedSelection: string | null,
    publish: OverviewProjectionPublication<
      Awaited<ReturnType<typeof readOverviewBloodPressureFacet>> | undefined
    >,
  ) =>
    run(
      async tx => {
        const { selection, witness } = await readOverviewPreferenceProof(tx);
        if (
          signal.aborted ||
          !current() ||
          witness !== expectedSelection ||
          !selection.includes('bloodPressure')
        )
          return;
        return readOverviewBloodPressureFacet(tx, now);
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

  return {
    chart,
    readSleepDisplay,
    readBodyMassDisplay: readQuantityDisplay('bodyMass'),
    readWorkoutsDisplay: readQuantityDisplay('workouts'),
    readBloodPressureDisplay,
    readSleepEpisode,
  };
}
