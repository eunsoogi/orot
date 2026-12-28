import type { EvidenceReference } from '@orot/agent-runtime';
import {
  HEALTH_PATTERN_METRICS,
  type HealthPatternMetric,
  healthPatternPlanById,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
import { healthContextDays } from '../../healthEvidence/healthContext/window';
import type { SavedHealthPattern } from '../../storage/savedHealthPattern';
import { healthPatternQuestion, labels } from './healthPatternQuestionLabels';
import { t } from '../../i18n';
import { formatRoundedDurationMinutes } from '../../i18n/healthDuration';
import {
  healthPatternSplitRuleKey,
  healthPatternWeekpartRule,
} from './healthPatternWeekpartRule';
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
  // Clock readings keep their local time; their differences are lengths of
  // time, like sleep (stored seconds) and activity (stored minutes).
  switch (measurement) {
    case 'local-minute':
      return delta
        ? formatRoundedDurationMinutes(value)
        : formatClockMinute(metric, Math.round(value));
    case 'seconds':
      return formatRoundedDurationMinutes(value / 60);
    case 'minutes':
      return formatRoundedDurationMinutes(value);
    case 'count':
      return t(
        metric === 'steps'
          ? 'healthPatterns.unit.steps'
          : 'healthPatterns.unit.sessions',
        { value: number.format(value) },
      );
    case 'BPM':
      return t('healthPatterns.unit.bpm', { value: number.format(value) });
    case 'kg':
      return t('healthPatterns.unit.kg', { value: number.format(value) });
    case 'mmHg':
      return t('healthPatterns.unit.pressure', { value: number.format(value) });
  }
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
    // Exact dates belong to the user-opened source detail, not the card.
    const days = healthContextDays(result.window).length;
    if (!days) return;
    // Older archives may hold a window that is not a whole number of weeks.
    const period =
      days % 7
        ? t('healthPatterns.savedPeriodDays', { days })
        : t('healthPatterns.savedPeriod', { weeks: days / 7 });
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
  const { exposure, outcome, id, group } = selected.plan;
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
      // Keep the archived projection, but show this one mean only once in the card.
      comparisonRepeatsStatement: true,
      comparison: t('healthPatterns.observed.nights', {
        value: formatValue(outcome, observed.mean),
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
  // The first sentence and the group line name the groups with the same words.
  const groups = weekpart ? 'weekpart' : timing ? 'timing' : 'amount';
  const upperIsGreater = outcomeDifference > 0;
  const change =
    HEALTH_PATTERN_METRICS[outcome].unit === 'local-minute'
      ? upperIsGreater
        ? 'Later'
        : 'Earlier'
      : upperIsGreater
        ? 'Higher'
        : 'Lower';
  const diff = formatValue(outcome, Math.abs(outcomeDifference), true);
  return {
    status: result.status,
    question: selected.question,
    period,
    statement: t(
      result.status === 'no-meaningful-difference'
        ? 'healthPatterns.comparison.noClearDifference'
        : `healthPatterns.comparison.${groups}${change}`,
      { diff },
    ),
    comparison: t(`healthPatterns.comparison.${groups}Groups`, {
      low: formatValue(outcome, lower.mean),
      high: formatValue(outcome, upper.mean),
    }),
    rule: weekpart
      ? healthPatternWeekpartRule(outcome)
      : t(healthPatternSplitRuleKey(selected.plan), {
          exposure: t(labels[exposure]),
          split,
        }),
    references: result.references,
  };
}
