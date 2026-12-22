import type { SqlDatabase } from '@orot/storage';
import { readHealthContextGeneration, sameGeneration } from './generation';
import { readHealthQuantityContext } from './quantityQuery';
import {
  readHealthPatternMealDays,
  type PatternMealDay,
} from './healthPatternMealAggregate';
import { patternMealSpans } from './healthPatternMealNight';
import {
  readHealthPatternSleepNights,
  type PatternSleepEpisode,
} from './healthPatternSleepAggregate';
import {
  readHealthPatternWorkoutDays,
  type PatternWorkoutDay,
} from './healthPatternWorkoutAggregate';
import { readHealthPatternStepMembership } from './healthPatternStepAggregate';
import type { HealthContextReader } from './reader';
import { healthContextReportCacheKey } from './reportCacheKey';
import type { HealthContextReport, HealthContextWindow } from './types';
import { healthContextDays, validateHealthContextWindow } from './window';

export type PatternMeasurementAggregate = Pick<
  HealthContextReport,
  | 'days'
  | 'quantities'
  | 'limitations'
  | 'mutationGeneration'
  | 'deletionGeneration'
> &
  Readonly<{
    stepDays: ReadonlyMap<string, number>;
    stepMembership: Awaited<ReturnType<typeof readHealthPatternStepMembership>>;
    sleepEpisodes: readonly PatternSleepEpisode[];
    /** Meal comparison only: also holds nights that began after midnight. */
    mealNights: readonly PatternSleepEpisode[];
    mealDays: ReadonlyMap<string, PatternMealDay>;
    workoutDays: ReadonlyMap<string, PatternWorkoutDay>;
  }>;
const committedMeasurementReaders = new WeakMap<
  HealthContextReader,
  (
    window: HealthContextWindow,
    signal: AbortSignal,
    current: () => boolean,
  ) => Promise<
    | {
        summary: PatternMeasurementAggregate;
        confirmGeneration(): Promise<boolean>;
      }
    | undefined
  >
>();

/** The real factory alone can serve the protected, fixed aggregate projection.
 * No raw rows, record IDs, report generation, or synthetic-reader fallback. */
export function readHealthPatternMeasurementAggregates(
  read: HealthContextReader,
  window: HealthContextWindow,
  signal: AbortSignal,
  current: () => boolean,
) {
  return committedMeasurementReaders.get(read)?.(window, signal, current);
}

/** The canonical reader registers its own DB, preparation and bounded cache. */
export function registerHealthPatternMeasurementAggregates(
  reader: HealthContextReader,
  database: SqlDatabase,
  prepare: () => Promise<void>,
  baseCache: ReadonlyMap<string, HealthContextReport>,
) {
  committedMeasurementReaders.set(reader, async (window, signal, current) => {
    const active = () => !signal.aborted && current();
    if (!active()) return undefined;
    const { from, to } = validateHealthContextWindow(window);
    // Recommendations have a small, fixed analysis period even if the shared
    // evidence reader can serve wider historical requests.
    if (
      to - from > 92 * 86_400_000 ||
      window.typedHeartRateCategory ||
      window.doseHistory
    )
      return undefined;
    const key = healthContextReportCacheKey(window, ['measurements']);
    const report = baseCache.get(key);
    await prepare();
    if (!active()) return undefined;
    const days = healthContextDays(window);
    let aggregate: PatternMeasurementAggregate | undefined;
    let sameMealDays = async () => false;
    await database.transaction(async tx => {
      const before = await readHealthContextGeneration(tx);
      if (!active()) return;
      const cached =
        report &&
        baseCache.get(key) === report &&
        sameGeneration(report, before);
      const measurements = cached
        ? {
            series: report.quantities,
            truncated: report.limitations.includes(
              'quantity_sensor_series_limit_reached',
            ),
          }
        : await readHealthQuantityContext(
            tx,
            days,
            signal,
            'pattern-point-measurements',
            window.dataAvailableThrough,
          );
      if (!active()) return;
      const stepMembership = await readHealthPatternStepMembership(
        tx,
        days,
        window.dataAvailableThrough,
      );
      if (!active()) return;
      const { sleepEpisodes, mealNights } = await readHealthPatternSleepNights(
        tx,
        days,
        window,
      );
      if (!active()) return;
      const mealSpans = patternMealSpans(days, mealNights, window.timeZone);
      const mealDays = await readHealthPatternMealDays(tx, mealSpans);
      // The shared generation does not count meal edits, so a summary proves
      // its meal days by reading the same aggregate again.
      sameMealDays = async () =>
        JSON.stringify([
          ...(await readHealthPatternMealDays(database, mealSpans)),
        ]) === JSON.stringify([...mealDays]);
      if (!active()) return;
      const workoutDays = await readHealthPatternWorkoutDays(
        tx,
        days,
        window.dataAvailableThrough,
      );
      const after = await readHealthContextGeneration(tx);
      if (active() && sameGeneration(before, after))
        aggregate = {
          days,
          quantities: measurements.series,
          stepDays: new Map(
            [...stepMembership].map(([date, row]) => [date, row.steps]),
          ),
          stepMembership,
          sleepEpisodes,
          mealNights,
          mealDays,
          workoutDays,
          limitations: measurements.truncated
            ? ['quantity_sensor_series_limit_reached']
            : [],
          ...after,
        };
    });
    if (!aggregate || !active()) return undefined;
    const committed = await readHealthContextGeneration(database);
    return active() && sameGeneration(aggregate, committed)
      ? withGenerationCheck(aggregate)
      : undefined;

    function withGenerationCheck(summary: PatternMeasurementAggregate) {
      return {
        summary,
        async confirmGeneration() {
          return (
            active() &&
            sameGeneration(
              summary,
              await readHealthContextGeneration(database),
            ) &&
            (await sameMealDays()) &&
            active()
          );
        },
      };
    }
  });
}
