import type { JsonObject } from '@orot/model-runtime';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { healthContextToolDescription } from './healthContextToolDefinition';
import { healthArgumentCorrection } from './healthArgumentCorrection';
import { appDataReads } from './appDataReads';
import {
  healthNumericObjectToolSchema,
  isCompactHealthNumericSchema,
} from '../healthEvidence/healthContext/numericRequest';
import {
  healthNumericOperationSchema,
  normalizeHealthNumericOperation,
} from '../healthEvidence/healthContext/numericOperation';

export function periodChoice(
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

function record(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Unwrap exactly one period for the original parser. Keep canonical input
 * flat so replay and the scoped reader see the same schema as older turns. */
function unpack(value: unknown): unknown {
  if (!record(value) || !Object.hasOwn(value, 'period')) return value;
  const { period, ...rest } = value;
  if (
    !record(period) ||
    Object.keys(period).length !== 2 ||
    Object.hasOwn(rest, 'days') ||
    Object.hasOwn(rest, 'window')
  )
    return;
  if (period.mode === 'duration' && record(period.recent)) {
    const { count, unit } = period.recent;
    if (
      Object.keys(period.recent).length !== 2 ||
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      (unit !== 'weeks' && unit !== 'days')
    )
      return;
    const total = count * (unit === 'weeks' ? 7 : 1);
    return Number.isSafeInteger(total) ? { ...rest, days: total } : undefined;
  }
  if (period.mode === 'dates' && record(period.fixedDates))
    return { ...rest, window: period.fixedDates };
  return undefined;
}

function periodFields(tool: EvidenceSearchTool) {
  if (
    tool.id !== appDataReads.health ||
    tool.sourceKind !== 'personal_record' ||
    tool.execution !== 'local_read_only'
  )
    return;
  const properties = tool.inputSchema.properties;
  if (!record(properties)) return;
  const { days, window, ...other } = properties;
  if (
    !record(days) ||
    days.type !== 'integer' ||
    !record(window) ||
    window.type !== 'object'
  )
    return;
  return { window, other, properties };
}

export function supportsGuidedPeriod(tool: EvidenceSearchTool) {
  return periodFields(tool) !== undefined;
}

/** The numeric operation is offered only on an admitted canonical reader. */
export function supportsGuidedNumericOperation(tool: EvidenceSearchTool) {
  return isCompactHealthNumericSchema(periodFields(tool)?.other.numeric);
}

/** All text adapters see the same choices. Only their wire conversion
 * decides whether to keep the hint. The reader owns all admission checks. */
export function guidedConversationPeriod(
  tool: EvidenceSearchTool,
  legacy = false,
  numericOperation = false,
): EvidenceSearchTool {
  const fields = periodFields(tool);
  if (!fields) return tool;
  const { window, other } = fields;
  const typedNumeric =
    numericOperation && isCompactHealthNumericSchema(other.numeric);
  const unpackInput = (value: unknown) => {
    const flat = unpack(value);
    if (!typedNumeric || !record(flat) || !Object.hasOwn(flat, 'numeric'))
      return flat;
    return { ...flat, numeric: normalizeHealthNumericOperation(flat.numeric) };
  };
  return {
    ...tool,
    // Guided proposals are normalized before the shared LangChain dispatch.
    // Validate the canonical numeric object there, not its original wire form.
    // The tagged guidance below and historical tool schemas remain unchanged.
    ...(typedNumeric && {
      normalizedInputSchema: {
        ...tool.inputSchema,
        properties: {
          ...fields.properties,
          numeric: healthNumericObjectToolSchema(),
        },
      },
    }),
    nativeToolIntegerMinimum: true,
    description: healthContextToolDescription(
      'rag',
      'duration',
      record(window.properties) &&
        Object.hasOwn(window.properties, 'heartRate'),
    ),
    nativeArgumentCorrection: rejected =>
      healthArgumentCorrection(rejected, unpackInput(rejected), tool),
    nativeToolInputSchema: {
      ...tool.inputSchema,
      properties: {
        period: {
          description: 'Copy the requested duration. Do not calculate dates.',
          anyOf: [
            periodChoice('duration', 'recent', {
              type: 'object',
              description: 'Recent days or weeks in the question',
              additionalProperties: false,
              required: ['count', 'unit'],
              properties: {
                count: { type: 'integer', minimum: 1 },
                unit: { type: 'string', enum: ['days', 'weeks'] },
              },
            }),
            periodChoice('dates', 'fixedDates', {
              ...window,
              description:
                'Only for explicit start and end dates provided by the user.',
            }),
          ],
        },
        ...other,
        ...(typedNumeric && { numeric: healthNumericOperationSchema() }),
        // A misspelled presentation choice must reach the common parser even
        // on transports that reject an enum mismatch before tool admission.
        // The domain enum is unchanged. Invalid detail can never reach search.
        ...(!legacy && {
          detail: {
            type: 'string',
            description: 'Use only summary (default), weekly or daily.',
          },
        }),
      },
    },
    parseInput: value => tool.parseInput(unpackInput(value)),
  };
}
