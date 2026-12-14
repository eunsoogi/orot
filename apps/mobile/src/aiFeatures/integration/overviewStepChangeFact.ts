import { localQueryTimestampKey } from '@orot/storage';
import { overviewComparisonFactMetrics } from '../../routes/overview/overviewComparisonMetrics';
import type { readSelectedOverviewStepChange } from '../../routes/overview/selectedOverviewStepChange';
import {
  decodeOverviewRevisionFields,
  overviewDependency,
  prepareOverviewMetricFact,
  restoreOverviewMetricFact,
  type OverviewFactInput,
} from './overviewMetricFactBuilder';

type Source = NonNullable<
  Awaited<ReturnType<typeof readSelectedOverviewStepChange>>
>;
type Input = OverviewFactInput<Source> & { kind?: OverviewComparisonKind };

export const overviewHeartRateComparisonView = 'overview_heart_rate_comparison';

export const overviewComparisonMetrics = {
  overview_steps_comparison: 'steps',
  overview_body_mass_comparison: 'bodyMass',
  overview_workout_duration_comparison: 'workouts',
  overview_sleep_comparison: 'sleep',
  [overviewHeartRateComparisonView]: 'heartRate',
  overview_blood_pressure_comparison: 'bloodPressure',
} as const;
export type OverviewComparisonKind = keyof typeof overviewComparisonMetrics;

export function isOverviewComparisonKind(
  value: unknown,
): value is OverviewComparisonKind {
  return (
    typeof value === 'string' && Object.hasOwn(overviewComparisonMetrics, value)
  );
}
type StepChangeReceipt = Readonly<{
  kind: OverviewComparisonKind;
  version: 1;
  asOf: string;
  revision: string;
}>;

/** A comparison cannot replay a daily Steps receipt or a generic period. */
export function decodeOverviewStepChangeReceipt(
  value: unknown,
): StepChangeReceipt | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (
    !isOverviewComparisonKind(v.kind) ||
    v.version !== 1 ||
    Object.keys(v).length !== 4
  )
    return;
  const fields = decodeOverviewRevisionFields(v);
  if (!fields) return;
  return Object.freeze({
    kind: v.kind,
    version: 1,
    asOf: fields.asOf,
    revision: fields.revision,
  });
}

function comparisonMembers({ source }: Source) {
  const { metric, period } = source;
  const change = metric.comparison;
  if (!change) return;
  const dates = new Set([...change.previousDates, ...change.recentDates]);
  const days = period.days.filter(day => !day.partial && dates.has(day.date));
  if (dates.size !== 14 || days.length !== 14) return;
  const members = days.map(day => ({
    date: day.date,
    from: localQueryTimestampKey(day.fromInclusive),
    to: localQueryTimestampKey(day.toExclusive),
    records: [] as (typeof source.observations)[number][],
  }));
  for (const row of source.observations) {
    const time = localQueryTimestampKey(row.record.effectiveAt);
    if ('intervalEvidence' in source) {
      if (!row.record.endedAt) return;
      const end = localQueryTimestampKey(row.record.endedAt);
      for (const day of members) {
        if (time < day.to && end > day.from) day.records.push(row);
      }
    } else {
      members.find(day => day.from <= time && time < day.to)?.records.push(row);
    }
  }
  // Point observations must match the selected series' daily counts. Sleep
  // intervals can contribute to multiple days but have one retained row ID.
  if (
    'matchedSeries' in source &&
    members.some(
      day =>
        day.records.length !==
        (source.matchedSeries.days.find(
          seriesDay => seriesDay.date === day.date,
        )?.samples ?? 0),
    )
  )
    return;
  const dayRecords = members.flatMap(day => day.records);
  const observations =
    'intervalEvidence' in source
      ? [...new Map(dayRecords.map(row => [row.record.id, row])).values()]
      : dayRecords;
  if (
    'intervalEvidence' in source &&
    observations.length !== source.observations.length
  )
    return;
  if (
    !observations.length ||
    observations.length > 4096 ||
    new Set(observations.map(row => row.record.id)).size !== observations.length
  )
    return;
  return { members, observations };
}

export function prepareOverviewStepChangeFact(input: Input & { asOf: Date }) {
  const { kind = 'overview_steps_comparison' } = input;
  return prepareOverviewMetricFact(input, {
    acceptsRead: (projected, asOf) =>
      projected.source.period.window.toExclusive === asOf,
    project(projected, asOf) {
      const membership = comparisonMembers(projected);
      if (!membership) return;
      const { source, fact } = projected;
      if (
        fact.metric !==
        overviewComparisonFactMetrics[overviewComparisonMetrics[kind]]
      )
        return;
      return {
        digestInput: {
          asOf,
          selectionWitness: source.selectionWitness,
          timeZone: source.metric.timeZone,
          tracker:
            'matchedSeries' in source
              ? source.matchedSeries.source
              : 'pairedComponents' in source
                ? 'blood_pressure_pairs'
                : 'sleep_intervals',
          days: membership.members.map(({ date, from, to, records }) => ({
            date,
            from,
            to,
            dependencies: records.map(row => overviewDependency(row.record)),
          })),
          fact,
        },
        finish(revision) {
          const retained = decodeOverviewStepChangeReceipt({
            kind,
            version: 1,
            asOf,
            revision,
          });
          return (
            retained && {
              retained,
              fact,
              sourceWindow: source.period.window,
              observations: membership.observations,
            }
          );
        },
      };
    },
  });
}

export function restoreOverviewStepChangeFact(
  value: unknown,
  input: Input & { now?: () => number },
) {
  return restoreOverviewMetricFact(
    value,
    input,
    decodeOverviewStepChangeReceipt,
    prepareOverviewStepChangeFact,
    receipt => receipt.kind === (input.kind ?? 'overview_steps_comparison'),
  );
}
