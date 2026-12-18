import { t } from '../../i18n';
import { formatOverviewMetricValue } from './metricFormatting';
import type { OverviewMetricProjection } from './metricProjection';
import {
  overviewBloodPressureMovement,
  overviewBloodPressurePeriodLabel,
} from './overviewBloodPressureChange';

const subjects = {
  sleep: 'overview.changeSubjectSleep',
  heartRate: 'overview.changeSubjectHeart',
  restingHeartRate: 'overview.changeSubjectRestingHeart',
  walkingHeartRate: 'overview.changeSubjectWalkingHeart',
  bodyMass: 'overview.changeSubjectWeight',
  workouts: 'overview.changeSubjectWorkout',
  bloodPressure: 'overview.changeSubjectBloodPressure',
} as const;

export type OverviewChangeSpan = Readonly<{
  kind: 'copy' | 'evidence';
  text: string;
}>;

// Mark only values inserted by the formatter; never search arbitrary digits in
// the rendered sentence (for example the 7 in the weekly comparison period).
const evidence = (text: string) => `\uE000${text}\uE001`;

function renderChange(markedCopy: string) {
  const spans = markedCopy
    .split(/[\uE000\uE001]/u)
    .flatMap((text, index): OverviewChangeSpan[] =>
      text ? [{ kind: index % 2 ? 'evidence' : 'copy', text }] : [],
    );
  return { spans, sentence: spans.map(span => span.text).join('') };
}

/** Sentence and spoken detail for one Recent Changes row. Blood pressure
 * describes both components from its own pair-based comparison. */
export function overviewCompactChangeText(metric: OverviewMetricProjection) {
  const value = (amount: number) =>
    formatOverviewMetricValue(metric.metric, amount, metric.unit);
  // Difference comparisons retain their established reporting resolution.
  const changeValue = (amount: number) =>
    formatOverviewMetricValue(metric.metric, amount, metric.unit, 'change');
  const sameTime = metric.sameTimeSteps;
  const change = metric.comparison;
  if (sameTime && metric.metric === 'steps') {
    const delta = sameTime.recent - sameTime.previous;
    const copy = renderChange(
      t('overview.changeTodaySteps', {
        movement: steps(delta, evidence(changeValue(Math.abs(delta)))),
      }),
    );
    return {
      ...copy,
      changed: delta !== 0,
      detail: `${copy.sentence} ${sameTime.previousDate}: ${value(sameTime.previous)}; ${sameTime.recentDate}: ${value(sameTime.recent)}`,
    };
  }
  if (
    !change ||
    !Number.isFinite(change.recent) ||
    !Number.isFinite(change.previous) ||
    change.previousCoverage <= 0 ||
    change.recentCoverage <= 0 ||
    change.previousCoverage > change.previousDates.length ||
    change.recentCoverage > change.recentDates.length
  )
    return undefined;
  const pressure = metric.bloodPressure?.comparison;
  const delta = change.recent - change.previous;
  const displayDelta = changeValue(Math.abs(delta));
  const unchanged = displayDelta === changeValue(0);
  if (metric.metric === 'bloodPressure' && !pressure) return undefined;
  const movement =
    metric.metric === 'steps'
      ? steps(delta, evidence(displayDelta), unchanged)
      : pressure
        ? overviewBloodPressureMovement(pressure, evidence)
        : unchanged
          ? t('overview.recentChangesSame')
          : t(
              delta > 0
                ? 'overview.recentChangesUp'
                : 'overview.recentChangesDown',
              { amount: evidence(displayDelta) },
            );
  const full =
    change.previousCoverage === change.previousDates.length &&
    change.recentCoverage === change.recentDates.length;
  const prefix = t(
    full ? 'overview.changeWeekly' : 'overview.changeObservedWeekly',
  );
  const copy = renderChange(
    metric.metric === 'steps'
      ? `${prefix} ${movement}.`
      : `${prefix} ${t(subjects[metric.metric])} ${movement}.`,
  );
  const detail = [
    copy.sentence.slice(0, -1),
    t('overview.comparisonPreviousPeriod'),
    `${change.previousDates[0]}–${change.previousDates.at(-1)}`,
    pressure
      ? overviewBloodPressurePeriodLabel(pressure.previous)
      : value(change.previous),
    t('overview.comparisonCoverage', {
      count: change.previousCoverage,
      total: change.previousDates.length,
    }),
    t('overview.comparisonRecentPeriod'),
    `${change.recentDates[0]}–${change.recentDates.at(-1)}`,
    pressure
      ? overviewBloodPressurePeriodLabel(pressure.recent)
      : value(change.recent),
    t('overview.comparisonCoverage', {
      count: change.recentCoverage,
      total: change.recentDates.length,
    }),
  ].join('. ');
  return {
    ...copy,
    detail,
    changed: pressure
      ? movement !== t('overview.recentChangesSame')
      : !unchanged,
  };
}

function steps(delta: number, amount: string, same = delta === 0): string {
  return same
    ? t('overview.changeStepsSame')
    : t(delta > 0 ? 'overview.changeStepsUp' : 'overview.changeStepsDown', {
        amount,
      });
}
