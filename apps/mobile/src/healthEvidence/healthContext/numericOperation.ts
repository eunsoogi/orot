import {
  healthNumericObjectToolSchema,
  parseHealthNumericRequests,
} from './numericRequest';

const operations = {
  comparison: ['comparison'],
  threshold: ['threshold'],
  both: ['comparison', 'threshold'],
} as const;

type Operation = keyof typeof operations;

/** A model selects an actual computation with typed arguments, not a delimited
 * string. Omitting numeric remains valid for every ordinary record lookup. */
export function healthNumericOperationSchema() {
  const { properties } = healthNumericObjectToolSchema();
  return {
    description:
      'Omit numeric for ordinary record lookups. For an explicit comparison or threshold count, choose the corresponding operation (both when both are requested). For a single-day value, request that day.',
    anyOf: (Object.keys(operations) as Operation[]).map(operation => ({
      type: 'object',
      additionalProperties: false,
      required: ['operation', ...operations[operation]],
      properties: {
        operation: { type: 'string', enum: [operation] },
        ...Object.fromEntries(
          operations[operation].map(field => [field, properties[field]]),
        ),
      },
    })),
  };
}

/** Normalize only an exact tagged operation to the existing domain grammar.
 * Unknown tags/mismatching fields are kept invalid for the original parser,
 * never silently removed. Canonical persisted input remains accepted as-is. */
export function normalizeHealthNumericOperation(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const { operation, ...fields } = value as Record<string, unknown>;
  if (typeof operation !== 'string' || !Object.hasOwn(operations, operation))
    return value;
  const required = operations[operation as Operation];
  if (
    Object.keys(fields).length !== required.length ||
    !required.every(field => Object.hasOwn(fields, field))
  )
    return value;
  return parseHealthNumericRequests(fields) ?? value;
}
