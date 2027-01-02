import {
  readableAmount,
  readableHealthMaterial,
  readableMinutes,
} from './readableHealthMaterial';
import { materialUnitWord } from './materialWords';
import { isFields, readablePeriod } from './readablePeriod';

const overviewKinds = new Set([
  'overview_step_fact',
  'overview_heart_rate',
  'overview_workout_heart_rate',
  'overview_workout_duration',
  'overview_sleep_episode',
  'overview_body_mass',
  'overview_step_change',
  'overview_body_mass_comparison',
  'overview_workout_duration_comparison',
  'overview_sleep_comparison',
  'overview_heart_rate_comparison',
  'overview_blood_pressure_comparison',
]);

export const isOverviewMaterialKind = (kind: string) => overviewKinds.has(kind);

/** The original computed fact and receipt stay with the registry. Only its
 * model-facing serialization changes, using the same display words as the
 * other record material. Each comparison still contains both whole windows. */
export function readableOverviewMaterial(
  kind: string,
  fact: Readonly<Record<string, unknown>>,
  timeZone?: string,
): Record<string, unknown> {
  if (kind === 'overview_step_fact' && typeof fact.count === 'number') {
    const { metric, count, ...rest } = fact;
    // The existing steps fact label and the named amount identify the metric.
    if (metric === 'steps')
      return readableHealthMaterial(
        {
          ...rest,
          steps: readableAmount(count as number, 'count', 'step_count'),
        },
        timeZone,
      );
  }
  if (
    kind === 'overview_workout_heart_rate' &&
    typeof fact.meanBpm === 'number'
  ) {
    const { category, meanBpm, ...rest } = fact;
    // The existing workout heart-rate label identifies the category.
    if (category !== 'workout_heart_rate')
      return readableHealthMaterial(fact, timeZone);
    const { period, ...readable } = readableHealthMaterial(
      {
        ...rest,
        mean: readableAmount(meanBpm as number, 'count/min', 'heart_rate'),
      },
      timeZone,
    );
    return { periodToExclusive: period, ...readable };
  }
  if (
    kind === 'overview_sleep_episode' &&
    typeof fact.asleepMinutes === 'number'
  ) {
    const { metric, asleepMinutes, ...rest } = fact;
    if (metric !== 'sleep') return readableHealthMaterial(fact, timeZone);
    return readableHealthMaterial(
      { ...rest, asleep: readableMinutes(asleepMinutes as number) },
      timeZone,
    );
  }
  if (
    typeof fact.metric === 'string' &&
    typeof fact.value === 'number' &&
    typeof fact.unit === 'string'
  ) {
    const { value, unit, metric, ...rest } = fact;
    const named =
      kind === 'overview_workout_duration' && metric === 'workout_duration'
        ? rest
        : { ...rest, metric };
    return readableHealthMaterial(
      {
        ...named,
        value: readableAmount(value as number, unit as string, fact.metric),
      },
      timeZone,
    );
  }
  if (
    isFields(fact.previous) &&
    isFields(fact.recent) &&
    typeof fact.previous.from === 'string' &&
    typeof fact.previous.through === 'string' &&
    typeof fact.recent.from === 'string' &&
    typeof fact.recent.through === 'string'
  ) {
    const {
      previous,
      recent,
      unit,
      magnitude,
      metric: rawMetric,
      ...rest
    } = fact;
    const metric = typeof rawMetric === 'string' ? rawMetric : '';
    const exactMetric: Readonly<Record<string, string>> = {
      overview_step_change: 'steps',
      overview_body_mass_comparison: 'body_mass',
      overview_workout_duration_comparison: 'workout_duration',
      overview_sleep_comparison: 'sleep',
      overview_heart_rate_comparison: 'heart_rate',
      overview_blood_pressure_comparison: 'blood_pressure',
    };
    const seriesUnit =
      typeof unit === 'string'
        ? unit
        : metric === 'steps'
          ? 'count'
          : undefined;
    const isDuration =
      seriesUnit === 'min' && ['sleep', 'workout_duration'].includes(metric);
    const sharedDays =
      typeof previous.totalDays === 'number' &&
      previous.totalDays === recent.totalDays
        ? previous.totalDays
        : undefined;
    const window = (value: Readonly<Record<string, unknown>>) => {
      const { from, through, totalDays, mean, ...other } = value;
      return {
        ...(typeof from === 'string' && typeof through === 'string'
          ? {
              [sharedDays === undefined ? 'daysInclusive' : 'days']:
                readablePeriod(
                  { fromInclusive: from, toInclusive: through },
                  timeZone,
                ),
            }
          : { from, through }),
        ...(sharedDays === undefined ? { totalDays } : {}),
        ...other,
        ...(mean === undefined
          ? {}
          : {
              mean:
                isDuration && typeof mean === 'number'
                  ? readableMinutes(mean)
                  : mean,
            }),
      };
    };
    return readableHealthMaterial(
      {
        ...rest,
        // The exact comparison label names this metric; keep any other value.
        ...(exactMetric[kind] === rawMetric ? {} : { metric: rawMetric }),
        ...(sharedDays === undefined ? {} : { inclusiveDaysEach: sharedDays }),
        previous: window(previous),
        recent: window(recent),
        ...(magnitude === undefined
          ? {}
          : {
              magnitude:
                isDuration && typeof magnitude === 'number'
                  ? readableMinutes(magnitude)
                  : magnitude,
            }),
        ...(seriesUnit === undefined || isDuration
          ? {}
          : {
              unit: materialUnitWord(
                seriesUnit,
                metric === 'steps' ? 'step_count' : metric,
              ),
            }),
      },
      timeZone,
    );
  }
  return readableHealthMaterial(fact, timeZone);
}
