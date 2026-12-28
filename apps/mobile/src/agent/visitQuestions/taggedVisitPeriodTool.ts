import { periodChoice } from '../../conversationTools/guidedHealthPeriod';
import { healthContextToolDescription } from '../../conversationTools/healthContextToolDefinition';
import type { JsonObject } from '@orot/model-runtime';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import {
  healthNumericObjectToolSchema,
  parseHealthNumericRequests,
} from '../../healthEvidence/healthContext/numericRequest';
import { visitInstantPattern } from '../../conversationTools/visitInstantPattern';

// ISO minutes with an explicit offset denote the same instant as adding
// zero seconds. Never infer a time, zone, or precision for date-only input.
function normalizeVisitInstant(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const match =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.exec(
      value,
    );
  if (!match) return value;
  const [, minute, second, zone] = match;
  return minute && zone
    ? minute + (second ?? ':00') + zone.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')
    : value;
}

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

// Keep the wire hint consistent with TimestampSchema without changing admission.
const visitWindowGuidance =
  'Period [fromInclusive,toExclusive). Use full ISO instants with Z or ±HH:MM (e.g. +09:00, not +0900 or dates alone), and an IANA zone like Asia/Seoul, not an offset.';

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

/** Give guided native schemas one tagged selector. Validate the exact
 * shape in the existing parser before admitting any local read. */
export function taggedVisitPeriodTool(
  tool: EvidenceSearchTool | undefined,
  localApple = false,
): EvidenceSearchTool | undefined {
  if (!tool || tool.id !== 'local-health-context') return tool;
  const properties = tool.inputSchema.properties;
  if (
    !properties ||
    typeof properties !== 'object' ||
    Array.isArray(properties)
  )
    return undefined;
  const { days, window, topics, detail, numeric } = properties as JsonObject;
  if (!days || !window || !topics || !detail) return undefined;
  const daySchema = objectRecord(days);
  if (!daySchema) return undefined;
  const windowSchema = objectRecord(window);
  const fields = objectRecord(windowSchema?.properties);
  const start = objectRecord(fields?.fromInclusive);
  const end = objectRecord(fields?.toExclusive);
  if (!windowSchema || !fields || !start || !end) return undefined;
  const guidedWindow = {
    ...windowSchema,
    description: visitWindowGuidance,
    properties: !localApple
      ? {
          ...fields,
          fromInclusive: { ...start, pattern: visitInstantPattern },
          toExclusive: { ...end, pattern: visitInstantPattern },
        }
      : fields,
  } as JsonObject;
  const decode = (value: unknown) => {
    const input = objectRecord(value);
    if (
      !input ||
      Object.keys(input).some(
        key =>
          !['period', 'topics', 'detail'].includes(key) &&
          (key !== 'numeric' || !numeric),
      )
    )
      return undefined;
    const { period, ...given } = input;
    // The local schema declares an object; a compact text means the same.
    const common =
      localApple && given.numeric !== undefined
        ? {
            ...given,
            numeric: parseHealthNumericRequests(given.numeric) ?? null,
          }
        : given;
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
          fromInclusive: normalizeVisitInstant(bounds.fromInclusive),
          toExclusive: normalizeVisitInstant(bounds.toExclusive),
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
    // The native integer guide cannot express the shared parser's positive bound implicitly.
    nativeToolIntegerMinimum: true,
    description:
      healthContextToolDescription('visit', 'tagged') +
      ' Supply complete ISO instants with Z or a numeric UTC offset; date-only bounds are not accepted.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        period: {
          anyOf: [
            periodChoice('relative', 'days', {
              ...(daySchema as JsonObject),
              minimum: 1,
            }),
            periodChoice('explicit', 'window', guidedWindow),
          ],
        },
        topics,
        detail,
        ...(numeric
          ? { numeric: localApple ? healthNumericObjectToolSchema() : numeric }
          : {}),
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
