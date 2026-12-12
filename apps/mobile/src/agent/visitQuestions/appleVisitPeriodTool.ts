import type { JsonObject } from '@orot/model-runtime';
import type { EvidenceSearchTool } from '@orot/agent-runtime';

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
            periodChoice('explicit', 'window', window),
          ],
        },
        topics,
        detail,
      },
    },
    parseInput(value) {
      const input = objectRecord(value);
      if (
        !input ||
        Object.keys(input).some(
          key => !['period', 'topics', 'detail'].includes(key),
        )
      )
        return undefined;
      const { period, ...common } = input;
      if (!Object.hasOwn(input, 'period')) return tool.parseInput(common);
      const scope = objectRecord(period);
      if (!scope) return undefined;
      if (
        scope.mode === 'relative' &&
        exactFields(scope, ['mode', 'days']) &&
        typeof scope.days === 'number'
      )
        return tool.parseInput({ ...common, days: scope.days });
      if (scope.mode !== 'explicit' || !exactFields(scope, ['mode', 'window']))
        return undefined;
      const bounds = objectRecord(scope.window);
      if (!bounds || !exactFields(bounds, windowKeys)) return undefined;
      return tool.parseInput({
        ...common,
        window: {
          fromInclusive: colonOffset(bounds.fromInclusive),
          toExclusive: colonOffset(bounds.toExclusive),
          timeZone: bounds.timeZone,
        },
      });
    },
  };
}
