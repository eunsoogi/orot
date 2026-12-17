import {
  createSecureOverviewSelectedChartRead,
  type RunSecureOverviewChart,
} from './secureOverviewSelectedChartRead';
import type { OverviewProjectionPublication } from './overviewReadContinuity';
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
  readOverviewPreferenceProof,
  type SelectedOverviewSnapshot,
} from '../routes/overview/selectedOverviewSnapshot';

/** Compose the canonical full selected chart and isolated facet reads behind
 * the same protected runner. */
export function createSecureOverviewChartReads(run: RunSecureOverviewChart) {
  const chart = createSecureOverviewSelectedChartRead(run);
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
