import type { HealthNumericRequests } from './numericProjection';

function object(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function date(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value))
    return false;
  const ms = Date.parse(value + 'T00:00:00Z');
  return (
    Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value
  );
}

function range(value: unknown) {
  const v = object(value);
  if (!v || Object.keys(v).sort().join(',') !== 'fromDate,toDateExclusive')
    return;
  const { fromDate, toDateExclusive } = v;
  if (date(fromDate) && date(toDateExclusive) && fromDate < toDateExclusive)
    return { fromDate, toDateExclusive };
}

const operators = ['gt', 'gte', 'lt', 'lte'] as const;
const isOperator = (value: unknown): value is (typeof operators)[number] =>
  operators.some(operator => operator === value);

export function parseHealthNumericRequests(
  value: unknown,
): HealthNumericRequests | undefined {
  const v = object(value);
  if (
    !v ||
    !Object.keys(v).length ||
    Object.keys(v).some(k => k !== 'comparison' && k !== 'threshold')
  )
    return;
  const compare = object(v.comparison);
  const before = range(compare?.before);
  const after = range(compare?.after);
  if (
    'comparison' in v &&
    (!compare ||
      Object.keys(compare).sort().join(',') !== 'after,before' ||
      !before ||
      !after ||
      before.toDateExclusive > after.fromDate)
  )
    return;
  const t = object(v.threshold);
  const threshold =
    t &&
    Object.keys(t).sort().join(',') === 'concept,operator,unit,value' &&
    typeof t.concept === 'string' &&
    t.concept.trim().length > 0 &&
    t.concept.length <= 64 &&
    typeof t.unit === 'string' &&
    t.unit.trim().length > 0 &&
    t.unit.length <= 24 &&
    isOperator(t.operator) &&
    typeof t.value === 'number' &&
    Number.isFinite(t.value)
      ? {
          concept: t.concept,
          unit: t.unit,
          operator: t.operator,
          value: t.value,
        }
      : undefined;
  if ('threshold' in v && !threshold) return;
  return {
    ...(before && after ? { comparison: { before, after } } : {}),
    ...(threshold ? { threshold } : {}),
  };
}

const dateRange = () => ({
  type: 'object',
  properties: {
    fromDate: { type: 'string' },
    toDateExclusive: { type: 'string' },
  },
  required: ['fromDate', 'toDateExclusive'],
  additionalProperties: false,
});

export const healthNumericToolSchema = () => ({
  type: 'object',
  description:
    'Use app-computed results, not arithmetic from rows. Compare nonoverlapping YYYY-MM-DD calendar periods contained in the requested window; end dates are exclusive. Threshold counts apply only to the exact concept and unit (sleep_asleep in min). Request a single day for a single-day value.',
  properties: {
    comparison: {
      type: 'object',
      properties: { before: dateRange(), after: { ...dateRange } },
      required: ['before', 'after'],
      additionalProperties: false,
    },
    threshold: {
      type: 'object',
      properties: {
        concept: { type: 'string' },
        unit: { type: 'string' },
        operator: { type: 'string', enum: [...operators] },
        value: { type: 'number' },
      },
      required: ['concept', 'unit', 'operator', 'value'],
      additionalProperties: false,
    },
  },
  additionalProperties: false,
});

type NumericFacts = {
  readonly thresholdDays?: { readonly matchingDays: number | null };
  readonly requestedComparison?: { readonly difference: number | null } | null;
};

export function unavailableNumericFacts(
  request: HealthNumericRequests | undefined,
  facts: Readonly<Record<string, unknown>>,
  typedHeart = false,
) {
  if (!request) return {};
  const { quantities, sleep } = facts as {
    readonly quantities?: readonly NumericFacts[];
    readonly sleep?: NumericFacts;
  };
  const series = quantities ?? (sleep ? [sleep] : []);
  const reason = typedHeart
    ? 'not_supported_for_typed_heart_rate'
    : 'not_available_in_selected_topic_and_period';
  const comparison =
    request.comparison &&
    !series.some(x => typeof x.requestedComparison?.difference === 'number')
      ? reason
      : undefined;
  const threshold =
    request.threshold &&
    !series.some(x => typeof x.thresholdDays?.matchingDays === 'number')
      ? reason
      : undefined;
  return comparison || threshold
    ? { numericUnavailable: { comparison, threshold } }
    : {};
}
