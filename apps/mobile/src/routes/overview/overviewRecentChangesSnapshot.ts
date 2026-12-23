import {
  overviewComparisonSource,
  type OverviewComparisonSource,
} from './overviewComparisonSource';
import {
  overviewCompactChangeText,
  type OverviewChangeSpan,
} from './overviewCompactChangeText';
import type { OverviewMetricProjection } from './metricProjection';
import {
  isOverviewSnapshotMetric,
  type OverviewMetric,
  type OverviewMetricChoice,
} from './metricSelection';

export type RecentChangesMetricMap = Readonly<
  Partial<Record<OverviewMetric, OverviewMetricProjection>>
>;

/** Each visible widget supplies at most one existing, bounded comparison. */
export function comparisonFor(
  choice: OverviewMetricChoice,
  metrics: RecentChangesMetricMap,
) {
  const keys: readonly OverviewMetric[] =
    choice === 'heartRate'
      ? ['restingHeartRate', 'heartRate', 'walkingHeartRate']
      : isOverviewSnapshotMetric(choice)
        ? [choice]
        : [];
  return keys.flatMap(key => {
    const metric = metrics[key];
    const text = metric && overviewCompactChangeText(metric);
    return metric && text ? [{ choice, metric, text }] : [];
  })[0];
}

type Finding = {
  readonly metric: OverviewMetric;
  readonly sentence: string;
  readonly spans: readonly OverviewChangeSpan[];
  readonly source?: OverviewComparisonSource;
};
export type RecentChangesSnapshot =
  | { readonly kind: 'unavailable' | 'empty' }
  | {
      readonly kind: 'ready';
      readonly findings: readonly Finding[];
    };

function detailPeriod(metric: OverviewMetricProjection) {
  const steps = metric.metric === 'steps' ? metric.sameTimeSteps : undefined;
  if (steps)
    return JSON.stringify(['same-clock', steps.previousDate, steps.recentDate]);
  const change = metric.comparison;
  // A partial aggregate cannot become a whole-period finding.
  if (
    !change?.previousDates.length ||
    !change.recentDates.length ||
    change.previousCoverage !== change.previousDates.length ||
    change.recentCoverage !== change.recentDates.length
  )
    return;
  return JSON.stringify([
    'whole-period',
    change.previousDates,
    change.recentDates,
  ]);
}

/** Keep the largest cohort of distinct eligible findings. Preserve the input
 * order within a cohort and use its first appearance to break ties. */
export function recentChangesSnapshot(
  rows: readonly NonNullable<ReturnType<typeof comparisonFor>>[],
  available: boolean,
): RecentChangesSnapshot {
  if (!available) return { kind: 'unavailable' };
  const cohorts = new Map<string, Map<OverviewMetric, Finding>>();
  const add = (
    metric: OverviewMetricProjection,
    text: ReturnType<typeof overviewCompactChangeText>,
  ) => {
    if (!text?.changed) return;
    const period = detailPeriod(metric);
    if (!period) return;
    const cohort = cohorts.get(period) ?? new Map<OverviewMetric, Finding>();
    const source = overviewComparisonSource(metric);
    if (!cohort.has(metric.metric))
      cohort.set(metric.metric, {
        metric: metric.metric,
        sentence: text.sentence,
        spans: text.spans,
        ...(source && { source }),
      });
    cohorts.set(period, cohort);
  };
  for (const { metric, text } of rows) {
    add(metric, text);
    // Keep the same-clock preview intact, while allowing Steps to join its
    // already-calculated weekly peers when that distinct cohort is larger.
    if (
      metric.metric === 'steps' &&
      metric.sameTimeSteps &&
      metric.comparison
    ) {
      const weekly = { ...metric, sameTimeSteps: undefined };
      add(weekly, overviewCompactChangeText(weekly));
    }
  }
  let leading: ReadonlyMap<OverviewMetric, Finding> | undefined;
  for (const cohort of cohorts.values())
    if (cohort.size > (leading?.size ?? 0)) leading = cohort;
  return leading
    ? { kind: 'ready', findings: [...leading.values()] }
    : { kind: 'empty' };
}
