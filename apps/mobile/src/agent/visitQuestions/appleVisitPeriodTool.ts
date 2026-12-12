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

/** Adapt only Apple's Visit period callback before the existing strict parser. */
export function appleVisitPeriodTool(
  tool: EvidenceSearchTool | undefined,
): EvidenceSearchTool | undefined {
  if (!tool || tool.id !== 'local-health-context') return tool;
  return {
    ...tool,
    // Apple guides the two optional fields separately. State their mutual
    // exclusion in the registered tool description without changing the parser.
    description:
      tool.description +
      ' Use either days or window, never both. Window timestamps must include seconds.',
    parseInput(value) {
      const input = objectRecord(value);
      const window = objectRecord(input?.window);
      if (
        !input ||
        input.days !== undefined ||
        !window ||
        Object.keys(window).length !== 3 ||
        !['fromInclusive', 'toExclusive', 'timeZone'].every(key =>
          Object.hasOwn(window, key),
        )
      )
        return tool.parseInput(value);

      const fromInclusive = colonOffset(window.fromInclusive);
      const toExclusive = colonOffset(window.toExclusive);
      if (
        fromInclusive === window.fromInclusive &&
        toExclusive === window.toExclusive
      )
        return tool.parseInput(value);
      return tool.parseInput({
        ...input,
        window: { ...window, fromInclusive, toExclusive },
      });
    },
  };
}
