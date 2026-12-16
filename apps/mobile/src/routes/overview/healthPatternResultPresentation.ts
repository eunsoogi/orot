import type { EvidenceReference } from '@orot/agent-runtime';
import {
  HEALTH_PATTERN_METRICS,
  type HealthPatternMetric,
  healthPatternPlanById,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
import { dateDisplayFormatter } from '../../i18n/dateDisplay';
import { healthContextDays } from '../../healthEvidence/healthContext/window';
import type { SavedHealthPattern } from '../../storage/savedHealthPattern';
import { healthPatternQuestion, labels } from './healthPatternQuestionLabels';
import { t } from '../../i18n';
import { healthPatternWeekpartRule } from './healthPatternWeekpartRule';
import type {
  ComparableHealthPattern,
  HealthPatternWindowWeeks,
  PreparedHealthPatternQuestion,
} from './healthPatternScreenTypes';

type ObservedGroup = Readonly<{ mean: number; count: number }>;
export type OwnedHealthPatternComparison = Readonly<{
  status: ComparableHealthPattern['status'];
  comparison:
    | { planId: string; observed: ObservedGroup }
    | {
        planId: string;
        exposureSplit: number | null;
        outcomeDifference: number;
        lower: ObservedGroup;
        upper: ObservedGroup;
      };
  references: readonly EvidenceReference[];
}>;

const number = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 });

function unit(metric: HealthPatternMetric) {
  switch (HEALTH_PATTERN_METRICS[metric].unit) {
    case 'local-minute':
    case 'seconds':
    case 'minutes':
      return 'healthPatterns.unit.minutes';
    case 'count':
      return metric === 'steps'
        ? 'healthPatterns.unit.steps'
        : 'healthPatterns.unit.sessions';
    case 'BPM':
      return 'healthPatterns.unit.bpm';
    case 'kg':
      return 'healthPatterns.unit.kg';
    case 'mmHg':
      return 'healthPatterns.unit.pressure';
  }
}

function formatClockMinute(metric: HealthPatternMetric, minute: number) {
  // The bedtime cohort is anchored at noon. Undo that offset for display.
  const clock = (minute + (metric === 'bedtime-clock' ? 720 : 0)) % 1440;
  const hour = String(Math.floor(clock / 60)).padStart(2, '0');
  const clockMinute = String(clock % 60).padStart(2, '0');
  return `${hour}:${clockMinute}`;
}

function formatClockBoundary(metric: HealthPatternMetric, minute: number) {
  if (Number.isInteger(minute))
    return t('healthPatterns.comparison.atClockMinute', {
      time: formatClockMinute(metric, minute),
    });
  return t('healthPatterns.comparison.betweenClockMinutes', {
    earlier: formatClockMinute(metric, Math.floor(minute)),
    later: formatClockMinute(metric, Math.ceil(minute)),
  });
}

function formatValue(
  metric: HealthPatternMetric,
  value: number,
  delta = false,
) {
  const measurement = HEALTH_PATTERN_METRICS[metric].unit;
  if (measurement === 'local-minute' && !delta)
    return formatClockMinute(metric, Math.round(value));
  const magnitude = measurement === 'seconds' ? value / 60 : value;
  return t(unit(metric), { value: number.format(magnitude) });
}

/** Display the already committed app-computed comparison without inferring clinical meaning.
 * The caller keeps the original result receipt for subsequent source reproof. */
export function presentOwnedHealthPattern(
  selected: PreparedHealthPatternQuestion,
  weeks: HealthPatternWindowWeeks,
  result: OwnedHealthPatternComparison,
): ComparableHealthPattern | undefined {
  return presentHealthPattern(
    selected,
    t('healthPatterns.period', { weeks }),
    result,
  );
}

/** Archived dates describe the recorded window, never 'recent' relative to reopening. */
export function presentSavedHealthPattern(result: SavedHealthPattern) {
  const plan = healthPatternPlanById(result.planId);
  if (!plan) return;
  try {
    const days = healthContextDays(result.window);
    const first = days[0],
      last = days.at(-1);
    if (!first || !last) return;
    const format = dateDisplayFormatter('ko-KR', {
      timeZone: result.window.timeZone,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
    const period = t('healthPatterns.savedPeriod', {
      from: format.format(new Date(first.fromInclusive)),
      to: format.format(new Date(last.fromInclusive)),
    });
    return presentHealthPattern(
      { plan, question: healthPatternQuestion(plan) },
      period,
      {
        status: result.status,
        comparison: result,
        references: [],
      },
    );
  } catch {
    return;
  }
}

function presentHealthPattern(
  selected: PreparedHealthPatternQuestion,
  period: string,
  result: OwnedHealthPatternComparison,
): ComparableHealthPattern | undefined {
  const { exposure, outcome, id, group, alignment } = selected.plan;
  if ('observed' in result.comparison) {
    const { observed, planId } = result.comparison;
    if (
      planId !== id ||
      group !== 'observed_nights' ||
      result.status !== 'ready' ||
      !Number.isFinite(observed.mean) ||
      observed.mean <= 0 ||
      !Number.isSafeInteger(observed.count) ||
      observed.count <= 0
    )
      return;
    return {
      status: result.status,
      question: selected.question,
      period,
      statement: t('healthPatterns.observed.mean', {
        value: formatValue(outcome, observed.mean),
      }),
      comparison: t('healthPatterns.observed.nights', {
        count: observed.count,
      }),
      rule: t('healthPatterns.observed.rule'),
      references: result.references,
    };
  }
  if (group === 'observed_nights') return;
  const { planId, exposureSplit, outcomeDifference, lower, upper } =
    result.comparison;
  const weekpart = group === 'weekday_vs_weekend_observed';
  if (
    planId !== id ||
    (weekpart
      ? exposureSplit !== null
      : exposureSplit === null || !Number.isFinite(exposureSplit)) ||
    ![outcomeDifference, lower.mean, upper.mean].every(Number.isFinite) ||
    ![lower.count, upper.count].every(
      count => Number.isSafeInteger(count) && count > 0,
    )
  )
    return undefined;
  const timing = HEALTH_PATTERN_METRICS[exposure].unit === 'local-minute';
  const split =
    exposureSplit === null
      ? ''
      : timing
        ? formatClockBoundary(exposure, exposureSplit)
        : formatValue(exposure, exposureSplit);
  const clockOutcome = HEALTH_PATTERN_METRICS[outcome].unit === 'local-minute';
  const diff = formatValue(outcome, Math.abs(outcomeDifference), true);
  return {
    status: result.status,
    question: selected.question,
    period,
    statement: t(
      result.status === 'no-meaningful-difference'
        ? 'healthPatterns.comparison.noClearDifference'
        : weekpart
          ? clockOutcome
            ? outcomeDifference > 0
              ? 'healthPatterns.comparison.weekpartLater'
              : 'healthPatterns.comparison.weekpartEarlier'
            : outcomeDifference > 0
              ? 'healthPatterns.comparison.weekpartHigher'
              : 'healthPatterns.comparison.weekpartLower'
          : clockOutcome
            ? outcomeDifference > 0
              ? 'healthPatterns.comparison.later'
              : 'healthPatterns.comparison.earlier'
            : outcomeDifference > 0
              ? 'healthPatterns.comparison.higher'
              : 'healthPatterns.comparison.lower',
      { diff },
    ),
    comparison: t(
      weekpart
        ? 'healthPatterns.comparison.weekpartGroups'
        : timing
          ? 'healthPatterns.comparison.timingGroups'
          : 'healthPatterns.comparison.amountGroups',
      {
        low: formatValue(outcome, lower.mean),
        high: formatValue(outcome, upper.mean),
        lowCount: lower.count,
        highCount: upper.count,
      },
    ),
    rule: weekpart
      ? healthPatternWeekpartRule(outcome)
      : timing
        ? t(
            alignment === 'same_civil_day' &&
              outcome === 'steps' &&
              (exposure === 'workout-start-clock' ||
                exposure === 'workout-end-clock')
              ? 'healthPatterns.comparison.workoutClockStepsRule'
              : 'healthPatterns.comparison.timingRule',
            { exposure: t(labels[exposure]), split },
          )
        : t(
            exposure === 'steps' &&
              alignment === 'same_civil_day' &&
              (outcome === 'workout-active-minutes' ||
                outcome === 'workout-elapsed-minutes' ||
                outcome === 'workout-sessions')
              ? 'healthPatterns.comparison.stepWorkoutRule'
              : 'healthPatterns.comparison.rule',
            { split },
          ),
    references: result.references,
  };
}
