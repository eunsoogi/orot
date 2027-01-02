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

/** Compact wire fields normalize to the same strict request used by saved callers. */
function compactNumeric(value: string) {
  if (!value || value.length > 192) return;
  const decoded: Record<string, unknown> = {};
  for (const clause of value.split(';')) {
    const split = clause.indexOf(':');
    if (split < 0) return;
    const tag = clause.slice(0, split);
    const fields = clause.slice(split + 1).split(',');
    if (tag === 'diff' && fields.length === 4 && !decoded.comparison) {
      const [beforeStart, beforeEnd, afterStart, afterEnd] = fields;
      decoded.comparison = {
        before: { fromDate: beforeStart, toDateExclusive: beforeEnd },
        after: { fromDate: afterStart, toDateExclusive: afterEnd },
      };
    } else if (tag === 'count' && fields.length === 4 && !decoded.threshold) {
      const [concept, unit, operator, amount] = fields;
      if (
        !amount ||
        !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/iu.test(amount)
      )
        return;
      decoded.threshold = { concept, unit, operator, value: Number(amount) };
    } else return;
  }
  return decoded;
}

export function parseHealthNumericRequests(
  value: unknown,
): HealthNumericRequests | undefined {
  const v = typeof value === 'string' ? compactNumeric(value) : object(value);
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

export const healthNumericToolSchema = () => ({
  type: 'string',
  description:
    'Use computed facts. diff:beforeStart,beforeEnd,afterStart,afterEnd (YYYY-MM-DD, ends exclusive); count:concept,unit,gt|gte|lt|lte,value (sleep_asleep,min). Join with ;. Single-day value: request that day.',
});

/** Recognize the canonical compact declaration, not a similarly named field. */
export function isCompactHealthNumericSchema(value: unknown) {
  const schema = object(value);
  const compact = healthNumericToolSchema();
  return (
    !!schema &&
    schema.type === compact.type &&
    schema.description === compact.description &&
    Object.keys(schema).length === 2
  );
}

/** The existing strict object grammar for local Apple Visit. This is not a new computed read. */
export function healthNumericObjectToolSchema() {
  const dateRange = {
    type: 'object',
    additionalProperties: false,
    required: ['fromDate', 'toDateExclusive'],
    properties: {
      fromDate: { type: 'string', description: 'Inclusive YYYY-MM-DD.' },
      toDateExclusive: { type: 'string', description: 'Exclusive YYYY-MM-DD.' },
    },
  };
  return {
    type: 'object',
    description:
      'Omit numeric unless the user explicitly requests a computed comparison or threshold count. Include before/after ranges for a comparison, or a concept, unit, operator and value for a count. Do not send empty objects, strings or placeholders.',
    additionalProperties: false,
    properties: {
      comparison: {
        type: 'object',
        additionalProperties: false,
        required: ['before', 'after'],
        properties: { before: dateRange, after: dateRange },
      },
      threshold: {
        type: 'object',
        additionalProperties: false,
        required: ['concept', 'unit', 'operator', 'value'],
        properties: {
          concept: { type: 'string' },
          unit: { type: 'string' },
          operator: { type: 'string', enum: [...operators] },
          value: { type: 'number' },
        },
      },
    },
  };
}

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
