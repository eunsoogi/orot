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

type Period = readonly [start: string, end: string];
type Finding = {
  readonly metric: OverviewMetric;
  readonly sentence: string;
  readonly spans: readonly OverviewChangeSpan[];
};
export type RecentChangesSnapshot =
  | { readonly kind: 'unavailable' | 'empty' }
  | {
      readonly kind: 'ready';
      readonly findings: readonly Finding[];
    };

/** Only already-published comparable facts enter the detail. Periods never mix. */
export function recentChangesSnapshot(
  rows: readonly NonNullable<ReturnType<typeof comparisonFor>>[],
  available: boolean,
): RecentChangesSnapshot {
  if (!available) return { kind: 'unavailable' };
  let period:
    { readonly previous: Period; readonly recent: Period } | undefined;
  const findings: Finding[] = [];
  for (const { metric, text } of rows) {
    if (
      !text.changed ||
      findings.some(finding => finding.metric === metric.metric)
    )
      continue;
    const steps = metric.metric === 'steps' ? metric.sameTimeSteps : undefined;
    const change = metric.comparison;
    const previous: Period | undefined = steps
      ? [steps.previousDate, steps.previousDate]
      : change?.previousDates[0] && change.previousDates.at(-1)
        ? [change.previousDates[0], change.previousDates.at(-1)!]
        : undefined;
    const recent: Period | undefined = steps
      ? [steps.recentDate, steps.recentDate]
      : change?.recentDates[0] && change.recentDates.at(-1)
        ? [change.recentDates[0], change.recentDates.at(-1)!]
        : undefined;
    if (!previous || !recent) continue;
    // Partial weekly aggregates aren't a whole-period finding here.
    if (
      !steps &&
      (!change ||
        change.previousCoverage !== change.previousDates.length ||
        change.recentCoverage !== change.recentDates.length)
    )
      continue;
    period ??= { previous, recent };
    if (
      period.previous[0] !== previous[0] ||
      period.previous[1] !== previous[1] ||
      period.recent[0] !== recent[0] ||
      period.recent[1] !== recent[1]
    )
      continue;
    // Date bounds and the dashboard's longer spoken detail stay out of the route.
    findings.push({
      metric: metric.metric,
      sentence: text.sentence,
      spans: text.spans,
    });
    if (findings.length === 3) break;
  }
  return period ? { kind: 'ready', findings } : { kind: 'empty' };
}
