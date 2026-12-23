import type { HealthPatternPlan } from './healthPatternCatalog';
import { supportedMixedPatternAvailability } from './healthPatternMixedAvailability';
import { pressureAvailability } from './healthPatternPressureCohorts';
import { selectedPatternMemberLimit } from './healthPatternMemberLimit';
import { sleepMassAvailability } from './healthPatternSleepMassCohorts';
import { nextWorkoutMassAvailability } from './healthPatternNextWorkoutMassCohorts';
import { workoutMassAvailability } from './healthPatternWorkoutMassCohorts';
import { compareTimestamps } from '@orot/domain';
import { measuredAvailability } from './healthPatternSummaryCohort';
import {
  freezeSupportedHealthPatternAvailability,
  type HealthPatternAvailability,
  type HealthPatternRecommendationSummary,
} from './healthPatternEligibility';
import {
  readHealthPatternMeasurementAggregates,
  type PatternMeasurementAggregate,
} from './healthPatternMeasurementReader';
import type { HealthContextReader } from './reader';
import type {
  HealthContextDay,
  HealthContextWindow,
  HealthQuantityDay,
  HealthQuantitySeries,
} from './types';

type Input = Readonly<{
  window: HealthContextWindow;
  signal: AbortSignal;
  current(): boolean;
  protectedDataAvailable(): Promise<boolean>;
  canSelectAdditionalPlan?(plan: HealthPatternPlan): boolean;
}>;
function singleSeries(
  members: readonly HealthQuantitySeries[],
  concept: string,
  unit: string,
) {
  const matches = members.filter(series => series.concept === concept);
  const member = matches[0];
  return matches.length === 1 &&
    member?.unit === unit &&
    member.source.split(':').every(Boolean)
    ? member
    : undefined;
}

function uniqueDays(series: HealthQuantitySeries) {
  const index = new Map<string, HealthQuantityDay | undefined>();
  for (const day of series.days)
    index.set(day.date, index.has(day.date) ? undefined : day);
  return index;
}

function recordedPoint(
  day: HealthContextDay,
  observed: HealthQuantityDay | undefined,
) {
  return observed &&
    observed.samples === 1 &&
    observed.firstAt === observed.lastAt &&
    Number.isFinite(observed.latest) &&
    observed.latest > 0 &&
    compareTimestamps(observed.firstAt, day.fromInclusive) >= 0 &&
    compareTimestamps(observed.firstAt, day.toExclusive) < 0
    ? observed
    : undefined;
}

/** Point comparisons require observed single-source days, not imputed data. */
function measurementAvailability(
  report: PatternMeasurementAggregate,
  canSelect: ((plan: HealthPatternPlan) => boolean) | undefined,
  window: HealthContextWindow,
): HealthPatternAvailability[] {
  const memberLimit = selectedPatternMemberLimit(window);
  const mass = report.limitations.includes(
    'quantity_sensor_series_limit_reached',
  )
    ? undefined
    : singleSeries(report.quantities, 'body_mass', 'kg');
  const weights = mass
    ? uniqueDays(mass)
    : new Map<string, HealthQuantityDay>();
  const weightDates = new Set(
    report.days
      .filter(day => !day.partial && recordedPoint(day, weights.get(day.date)))
      .map(day => day.date),
  );
  const activityAndSleep = canSelect
    ? [
        ...sleepMassAvailability(
          report.sleepEpisodes,
          weightDates,
          canSelect,
          memberLimit,
        ),
        ...workoutMassAvailability(
          report.workoutDays,
          weightDates,
          canSelect,
          memberLimit,
        ),
        ...nextWorkoutMassAvailability(
          report.workoutDays,
          weightDates,
          canSelect,
          memberLimit,
          window.timeZone,
        ),
      ]
    : [];
  if (!mass) return activityAndSleep;
  const observedSteps = report.days.flatMap(day => {
    const steps = report.stepMembership.get(day.date);
    return !day.partial && steps && recordedPoint(day, weights.get(day.date))
      ? [steps]
      : [];
  });
  const stepAvailability =
    observedSteps.reduce((sum, row) => sum + row.packetCount, 0) <= memberLimit
      ? measuredAvailability(
          'steps',
          'body-mass',
          observedSteps.map(row => ({
            exposure: row.steps,
            selectedReferenceCount: 2,
          })),
        )
      : [];
  const systolic = singleSeries(
    report.quantities,
    'blood pressure systolic',
    'mmHg',
  );
  const diastolic = singleSeries(
    report.quantities,
    'blood pressure diastolic',
    'mmHg',
  );
  if (!systolic || !diastolic || systolic.source !== diastolic.source)
    return [...activityAndSleep, ...stepAvailability];
  const high = uniqueDays(systolic);
  const low = uniqueDays(diastolic);
  const measuredWeights = new Map(
    report.days.flatMap(day => {
      const observed =
        !day.partial && recordedPoint(day, weights.get(day.date));
      return observed ? [[day.date, observed.latest] as const] : [];
    }),
  );
  const pressure = report.days.flatMap(day => {
    if (day.partial) return [];
    const upper = recordedPoint(day, high.get(day.date));
    const lower = recordedPoint(day, low.get(day.date));
    // Concurrent component observations qualify together; selected detail
    // must still resolve exact references through its protected owner.
    return upper && lower && upper.firstAt === lower.firstAt
      ? [{ date: day.date, systolic: upper.latest }]
      : [];
  });
  const additions = pressureAvailability(pressure, measuredWeights);
  return [...activityAndSleep, ...stepAvailability, ...additions];
}

/** Read exact existing local aggregates under the caller's active feature
 * owner. Output contains only cohort eligibility; it is not an answer and
 * may not be reused as authorization for future selected detail reads. */
export async function readCommittedHealthPatternRecommendations(
  reader: HealthContextReader,
  input: Input,
): Promise<HealthPatternRecommendationSummary> {
  const { signal, current, protectedDataAvailable } = input;
  const retired = () => signal.aborted || !current();
  const window = Object.freeze({ ...input.window });
  try {
    if (!retired() && (await protectedDataAvailable()) && !retired()) {
      const report = await readHealthPatternMeasurementAggregates(
        reader,
        window,
        signal,
        current,
      );
      if (report && !retired()) {
        const summary = Object.freeze({
          status: 'ready' as const,
          window,
          availability: freezeSupportedHealthPatternAvailability(
            [
              ...measurementAvailability(
                report.summary,
                input.canSelectAdditionalPlan,
                window,
              ),
              ...supportedMixedPatternAvailability(
                report.summary,
                window,
                input.canSelectAdditionalPlan,
              ),
            ],
            input.canSelectAdditionalPlan,
          ),
        });
        summaryGenerationChecks.set(
          summary,
          async () =>
            !retired() &&
            (await protectedDataAvailable()) &&
            !retired() &&
            (await report.confirmGeneration()) &&
            !retired(),
        );
        return summary;
      }
    }
    return { status: retired() ? 'cancelled' : 'unavailable' };
  } catch {
    return { status: retired() ? 'cancelled' : 'unavailable' };
  }
}
const summaryGenerationChecks = new WeakMap<
  HealthPatternRecommendationSummary,
  () => Promise<boolean>
>();

/** Prior authorization is not current data. Recheck the opaque producer
 * receipt before offering or modeling recommendations; never admit copies. */
export async function confirmHealthPatternRecommendationGeneration(
  summary: HealthPatternRecommendationSummary,
): Promise<boolean> {
  try {
    return (await summaryGenerationChecks.get(summary)?.()) === true;
  } catch {
    return false;
  }
}
