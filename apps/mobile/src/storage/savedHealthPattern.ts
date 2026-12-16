import { completePatternDays } from '../healthEvidence/healthContext/healthPatternEligibility';
import {
  healthPatternPlanById,
  recordedSleepPlan,
} from '../healthEvidence/healthContext/healthPatternCatalog';
import { validateHealthContextWindow } from '../healthEvidence/healthContext/window';
import type { HealthContextWindow } from '../healthEvidence/healthContext/types';
import type { PatternPresentation } from '../aiFeatures/integration/healthPatternAnswerTask';

interface Group {
  readonly mean: number;
  readonly count: number;
}
/** App-owned display values stored with the same protected conversation turn.
 * This attachment never restores a request, provider capability, or tool/read permit. */
interface SavedHealthComparison {
  readonly version: 1;
  readonly planId: string;
  readonly window: HealthContextWindow;
  readonly status: 'ready' | 'no-meaningful-difference';
  readonly presentation: Exclude<PatternPresentation, 'observed-average'>;
  readonly outcomeDifference: number;
  readonly worthwhileDifference: number;
  readonly exposureSplit: number | null;
  readonly lower: Group;
  readonly upper: Group;
}
export type SavedHealthPattern =
  | SavedHealthComparison
  | Readonly<{
      version: 2;
      planId: string;
      window: HealthContextWindow;
      status: 'ready';
      presentation: 'observed-average';
      observed: Group;
    }>;
const object = (x: unknown): x is Record<string, unknown> =>
  Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const keys = (x: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(x).every(key => allowed.includes(key));
const finite = (x: unknown): x is number =>
  typeof x === 'number' && Number.isFinite(x);
function group(x: unknown): Group | undefined {
  if (
    !object(x) ||
    !keys(x, ['mean', 'count']) ||
    !finite(x.mean) ||
    !finite(x.count) ||
    !Number.isSafeInteger(x.count) ||
    x.count <= 0 ||
    x.count > 56
  )
    return;
  return { mean: x.mean, count: x.count };
}
function timeWindow(x: unknown): HealthContextWindow | undefined {
  if (
    !object(x) ||
    !keys(x, [
      'fromInclusive',
      'toExclusive',
      'timeZone',
      'dataAvailableThrough',
    ]) ||
    typeof x.fromInclusive !== 'string' ||
    typeof x.toExclusive !== 'string' ||
    typeof x.timeZone !== 'string' ||
    (x.dataAvailableThrough !== undefined &&
      typeof x.dataAvailableThrough !== 'string')
  )
    return;
  const window: HealthContextWindow = {
    fromInclusive: x.fromInclusive,
    toExclusive: x.toExclusive,
    timeZone: x.timeZone,
    ...(x.dataAvailableThrough === undefined
      ? {}
      : { dataAvailableThrough: x.dataAvailableThrough }),
  };
  try {
    const { from, to } = validateHealthContextWindow(window);
    if (to - from > 57 * 86_400_000) return;
  } catch {
    return;
  }
  return window;
}

export function decodeSavedHealthPattern(
  value: unknown,
): SavedHealthPattern | undefined {
  if (!object(value)) return;
  // A one-series result has no split, second group or inferred difference.
  // Keep the original comparison format and reject mixed attachments.
  if (value.version === 2) {
    const window = timeWindow(value.window);
    const observed = group(value.observed);
    if (
      !keys(value, [
        'version',
        'planId',
        'window',
        'status',
        'presentation',
        'observed',
      ]) ||
      value.planId !== recordedSleepPlan.id ||
      value.status !== 'ready' ||
      value.presentation !== 'observed-average' ||
      !window ||
      window.dataAvailableThrough !== undefined ||
      !observed ||
      observed.mean <= 0 ||
      observed.mean * observed.count * 1000 >
        Date.parse(window.toExclusive) - Date.parse(window.fromInclusive) ||
      observed.count >= completePatternDays(window)
    )
      return;
    return {
      version: 2,
      planId: recordedSleepPlan.id,
      window,
      status: value.status,
      presentation: value.presentation,
      observed,
    };
  }
  if (
    value.version !== 1 ||
    !keys(value, [
      'version',
      'planId',
      'window',
      'status',
      'presentation',
      'outcomeDifference',
      'worthwhileDifference',
      'exposureSplit',
      'lower',
      'upper',
    ]) ||
    typeof value.planId !== 'string' ||
    !finite(value.outcomeDifference) ||
    !finite(value.worthwhileDifference) ||
    value.worthwhileDifference <= 0 ||
    !(value.exposureSplit === null || finite(value.exposureSplit))
  )
    return;
  const {
    planId,
    status,
    presentation,
    outcomeDifference,
    worthwhileDifference,
    exposureSplit,
  } = value;
  const lower = group(value.lower),
    upper = group(value.upper),
    window = timeWindow(value.window);
  const plan = healthPatternPlanById(planId);
  if (
    !window ||
    !plan ||
    plan === recordedSleepPlan ||
    (plan.group === 'weekday_vs_weekend_observed'
      ? exposureSplit !== null
      : exposureSplit === null) ||
    !lower ||
    !upper ||
    Math.min(lower.count, upper.count) < plan.minimumPerGroup ||
    lower.count + upper.count < plan.minimumComparablePairs ||
    lower.count + upper.count > 56 ||
    upper.mean - lower.mean !== outcomeDifference
  )
    return;
  const meaningful = Math.abs(outcomeDifference) >= worthwhileDifference;
  if (
    (meaningful &&
      (status !== 'ready' ||
        (presentation !== 'group-comparison' &&
          presentation !== 'difference-first'))) ||
    (!meaningful &&
      (status !== 'no-meaningful-difference' ||
        presentation !== 'no-meaningful-difference'))
  )
    return;
  if (status !== 'ready' && status !== 'no-meaningful-difference') return;
  if (
    presentation !== 'group-comparison' &&
    presentation !== 'difference-first' &&
    presentation !== 'no-meaningful-difference'
  )
    return;
  return {
    version: 1,
    planId,
    window,
    status,
    presentation,
    outcomeDifference,
    worthwhileDifference,
    exposureSplit,
    lower,
    upper,
  };
}

export function validSavedHealthPatternArtifact(
  value: Record<string, unknown>,
) {
  if (value.healthPattern === undefined) return true;
  const pattern = decodeSavedHealthPattern(value.healthPattern);
  return (
    value.status === 'complete' &&
    !value.submittedInput &&
    !value.entryIntent &&
    !value.healthSummary &&
    !value.visitQuestions &&
    !value.dailyReport &&
    !value.treatmentContext &&
    Array.isArray(value.sources) &&
    value.sources.length > 0 &&
    Array.isArray(value.citations) &&
    value.citations.length > 0 &&
    pattern !== undefined &&
    (pattern.version === 1 || value.citations.length >= pattern.observed.count)
  );
}
