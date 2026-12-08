import { localQueryTimestampKey } from '@orot/storage';
import { fingerprintConsentSnapshot } from '../../agent/execution/consentFingerprint';
import { overviewComparisonFactMetrics } from '../../routes/overview/overviewComparisonMetrics';
import type { readSelectedOverviewStepChange } from '../../routes/overview/selectedOverviewStepChange';
import { fingerprint, stableJson } from './evidenceUtils';

type Source = NonNullable<
  Awaited<ReturnType<typeof readSelectedOverviewStepChange>>
>;
type Input = {
  kind?: OverviewComparisonKind;
  read(asOf: Date, signal: AbortSignal): Promise<Source | undefined>;
  signal: AbortSignal;
  owner: { current(): boolean; protectedDataAvailable(): Promise<boolean> };
};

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
    Object.keys(v).length !== 4 ||
    typeof v.asOf !== 'string' ||
    typeof v.revision !== 'string' ||
    !/^sha256:[0-9a-f]{64}$/.test(v.revision)
  )
    return;
  const asOf = new Date(v.asOf);
  if (!Number.isFinite(asOf.getTime()) || asOf.toISOString() !== v.asOf) return;
  return Object.freeze({
    kind: v.kind,
    version: 1,
    asOf: v.asOf,
    revision: v.revision,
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

/** Rebuild the same exact comparison under the current protected owner; rows
 * and the rich source stay local. A witnessed loss permanently retires use. */
export async function prepareOverviewStepChangeFact(
  input: Input & { asOf: Date },
) {
  const { owner, signal, read, kind = 'overview_steps_comparison' } = input;
  if (!Number.isFinite(input.asOf.getTime())) return;
  const asOf = input.asOf.toISOString();
  const current = (demand: AbortSignal) =>
    !signal.aborted && !demand.aborted && owner.current() === true;
  const protectedCurrent = async (demand: AbortSignal) =>
    current(demand) &&
    (await owner.protectedDataAvailable()) === true &&
    current(demand);
  const project = async (demand: AbortSignal) => {
    try {
      if (!(await protectedCurrent(demand))) return;
      const projected = await read(new Date(asOf), demand);
      if (
        !projected ||
        projected.source.period.window.toExclusive !== asOf ||
        !(await protectedCurrent(demand))
      )
        return;
      const membership = comparisonMembers(projected);
      if (!membership) return;
      const { source, fact } = projected;
      if (
        fact.metric !==
        overviewComparisonFactMetrics[overviewComparisonMetrics[kind]]
      )
        return;
      const digest = await fingerprintConsentSnapshot(
        stableJson({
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
            dependencies: records.map(row => ({
              id: row.record.id,
              revision: fingerprint(row.record),
            })),
          })),
          fact,
        }),
      );
      if (!(await protectedCurrent(demand))) return;
      const retained = decodeOverviewStepChangeReceipt({
        kind,
        version: 1,
        asOf,
        revision: 'sha256:' + digest,
      });
      return (
        retained && {
          retained,
          fact,
          sourceWindow: source.period.window,
          observations: membership.observations,
        }
      );
    } catch {
      // Unknown protection, timestamp or source identity never becomes a fact.
    }
  };
  const initial = await project(signal);
  if (!initial) return;
  let retired = false;
  return {
    ...initial,
    async revalidate(demand: AbortSignal) {
      if (retired) return false;
      const fresh = await project(demand);
      if (fresh?.retained.revision !== initial.retained.revision)
        retired = true;
      return !retired;
    },
  };
}

export async function restoreOverviewStepChangeFact(
  value: unknown,
  input: Input & { now?: () => number },
) {
  const receipt = decodeOverviewStepChangeReceipt(value);
  if (!receipt || receipt.kind !== (input.kind ?? 'overview_steps_comparison'))
    return;
  const asOf = new Date(receipt.asOf);
  if (asOf.getTime() > (input.now ?? Date.now)()) return;
  const fresh = await prepareOverviewStepChangeFact({ ...input, asOf });
  if (fresh?.retained.revision === receipt.revision) return fresh;
}
