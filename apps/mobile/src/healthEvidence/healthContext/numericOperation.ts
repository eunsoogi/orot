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
 * string. Declare each canonical payload once instead of repeating both schemas
 * in a union. The common parser checks exactly which fields the operation needs;
 * omission of numeric remains valid for every ordinary record lookup. */
export function healthNumericOperationSchema() {
  const { properties } = healthNumericObjectToolSchema();
  return {
    type: 'object',
    description:
      'Omit numeric for ordinary lookups. For an explicit calculation, comparison requires only comparison; threshold requires only threshold; both requires both. For a single-day value, request that day.',
    additionalProperties: false,
    required: ['operation'],
    properties: {
      operation: { type: 'string', enum: Object.keys(operations) },
      ...properties,
    },
  };
}

/** Normalize only an exact tagged operation to the existing domain grammar.
 * Unknown tags/mismatching fields are kept invalid for the original parser,
 * never silently removed. The new typed reader also canonicalizes an older
 * compact string accepted by the same parser; archived readers keep their wire. */
export function normalizeHealthNumericOperation(value: unknown): unknown {
  if (typeof value === 'string')
    return parseHealthNumericRequests(value) ?? value;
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
