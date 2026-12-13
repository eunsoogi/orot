import type { JsonObject } from '@orot/model-runtime';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { visitInstantPattern } from '../../providers/apple/schema-helpers';

// An Apple string property can yield an ISO basic numeric offset. Insert only
// its missing separator; leave date, zone, precision and validation untouched.
function colonOffset(value: unknown): unknown {
  return typeof value === 'string'
    ? value.replace(
        /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?[+-]\d{2})(\d{2})$/,
        '$1:$2',
      )
    : value;
}

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

const windowKeys = ['fromInclusive', 'toExclusive', 'timeZone'] as const;

function exactFields(
  value: Record<string, unknown>,
  fields: readonly string[],
): boolean {
  return (
    Object.keys(value).length === fields.length &&
    fields.every(field => Object.hasOwn(value, field))
  );
}

function periodChoice(
  mode: string,
  field: string,
  payload: JsonObject[string],
) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['mode', field],
    properties: { mode: { type: 'string', enum: [mode] }, [field]: payload },
  };
}

/** Give Apple one optional tagged selector, not two independent fields. Its
 * SDK guide is not authorization: decode exact shapes and keep the old parser. */
export function appleVisitPeriodTool(
  tool: EvidenceSearchTool | undefined,
): EvidenceSearchTool | undefined {
  if (!tool || tool.id !== 'local-health-context') return tool;
  const properties = tool.inputSchema.properties;
  if (
    !properties ||
    typeof properties !== 'object' ||
    Array.isArray(properties)
  )
    return undefined;
  const { days, window, topics, detail } = properties as JsonObject;
  if (!days || !window || !topics || !detail) return undefined;
  const windowSchema = objectRecord(window);
  const bounds = objectRecord(windowSchema?.properties);
  const start = objectRecord(bounds?.fromInclusive);
  const end = objectRecord(bounds?.toExclusive);
  if (!windowSchema || !bounds || !start || !end) return undefined;
  const guidedWindow = {
    ...windowSchema,
    properties: {
      ...bounds,
      fromInclusive: { ...start, pattern: visitInstantPattern },
      toExclusive: { ...end, pattern: visitInstantPattern },
    },
  } as JsonObject;
  const decode = (value: unknown) => {
    const input = objectRecord(value);
    if (
      !input ||
      Object.keys(input).some(
        key => !['period', 'topics', 'detail'].includes(key),
      )
    )
      return undefined;
    const { period, ...common } = input;
    if (!Object.hasOwn(input, 'period')) {
      const canonical = tool.parseInput(common);
      return canonical ? { canonical, domain: canonical } : undefined;
    }
    const scope = objectRecord(period);
    if (!scope) return undefined;
    let domain: JsonObject | undefined;
    if (
      scope.mode === 'relative' &&
      exactFields(scope, ['mode', 'days']) &&
      typeof scope.days === 'number'
    ) {
      domain = tool.parseInput({ ...common, days: scope.days });
    } else {
      if (scope.mode !== 'explicit' || !exactFields(scope, ['mode', 'window']))
        return undefined;
      const bounds = objectRecord(scope.window);
      if (!bounds || !exactFields(bounds, windowKeys)) return undefined;
      domain = tool.parseInput({
        ...common,
        window: {
          fromInclusive: colonOffset(bounds.fromInclusive),
          toExclusive: colonOffset(bounds.toExclusive),
          timeZone: bounds.timeZone,
        },
      });
    }
    if (!domain) return undefined;
    const { days: canonicalDays, window: canonicalWindow, ...rest } = domain;
    const canonical: JsonObject =
      scope.mode === 'relative' &&
      canonicalDays !== undefined &&
      canonicalWindow === undefined
        ? { ...rest, period: { mode: 'relative', days: canonicalDays } }
        : scope.mode === 'explicit' &&
            canonicalWindow !== undefined &&
            canonicalDays === undefined
          ? { ...rest, period: { mode: 'explicit', window: canonicalWindow } }
          : {};
    return canonical.period ? { canonical, domain } : undefined;
  };
  return {
    ...tool,
    description:
      tool.description +
      ' For a bounded lookup, use one period with mode relative or explicit. Explicit timestamps must include seconds.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        period: {
          anyOf: [
            periodChoice('relative', 'days', days),
            periodChoice('explicit', 'window', guidedWindow),
          ],
        },
        topics,
        detail,
      },
    },
    // LangChain and protected replay both reparse the normalized input.
    // Keep the tagged shape there; only the exact local dispatcher unwraps it.
    parseInput: value => decode(value)?.canonical,
    async search(request, runtime) {
      const decoded = decode(request.input);
      if (!decoded || request.signal.aborted)
        throw new Error('Invalid or cancelled Visit period request.');
      const domainRequest = { ...request, input: decoded.domain };
      return runtime === undefined
        ? tool.search(domainRequest)
        : tool.search(domainRequest, runtime);
    },
  };
}
