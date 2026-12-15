import type { JsonObject } from '@orot/model-runtime';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { healthContextToolDescription } from './healthContextToolDefinition';
import { healthArgumentCorrection } from './healthArgumentCorrection';
import { appDataReads } from './appDataReads';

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

/** Guide the on-device Conversation model away from mutually exclusive
 * arguments. No dates or topic are inferred. The existing read checks still
 * own consent, scope, invalid periods and evidence validation. */
export function guidedConversationPeriod(
  tool: EvidenceSearchTool,
): EvidenceSearchTool {
  if (
    tool.id !== appDataReads.health ||
    tool.sourceKind !== 'personal_record' ||
    tool.execution !== 'local_read_only' ||
    tool.nativeToolIntegerMinimum !== true
  )
    return tool;
  const properties = tool.inputSchema.properties;
  if (!record(properties)) return tool;
  const { days, window, ...other } = properties;
  if (
    !record(days) ||
    days.type !== 'integer' ||
    !record(window) ||
    window.type !== 'object'
  )
    return tool;
  return {
    ...tool,
    description: healthContextToolDescription(
      'rag',
      'duration',
      record(window.properties) &&
        Object.hasOwn(window.properties, 'heartRate'),
    ),
    nativeArgumentCorrection: rejected =>
      healthArgumentCorrection(rejected, unpack(rejected), tool),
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
      },
    },
    parseInput: value => tool.parseInput(unpack(value)),
  };
}
