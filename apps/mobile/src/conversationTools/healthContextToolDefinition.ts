import { appDataReads } from './appDataReads';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import {
  HEALTH_CONTEXT_HEART_RATE_CATEGORIES,
  HEALTH_CONTEXT_HEART_RATE_MAX_DAYS,
  HEALTH_CONTEXT_TOPICS,
} from '../healthEvidence/healthContext/types';

// Keep the wire hint consistent with TimestampSchema without changing admission.
const visitTimestampHint =
  'Use a full ISO timestamp with Z or a colon-separated offset (for example, 2026-01-01T00:00:00+09:00). Do not send a date alone or an offset like +0900.';

export type HealthContextToolDefinition = Pick<
  EvidenceSearchTool,
  | 'id'
  | 'sourceKind'
  | 'execution'
  | 'description'
  | 'inputSchema'
  | 'nativeToolIntegerMinimum'
>;

export function healthContextToolDescription(
  feature: 'disease' | 'rag' | 'visit',
  periodShape: 'top-level' | 'tagged' = 'top-level',
  heartRate = feature === 'rag',
): string {
  if (periodShape === 'tagged')
    return 'Read imported health. Omit period for all history. For a narrower scope use period {mode:"relative",days:7} or {mode:"explicit",window:{fromInclusive,toExclusive,timeZone}}. Never send days or window at the top level. Use [fromInclusive,toExclusive) ISO bounds in the requested IANA zone. Choose topics and summary/weekly/daily detail. Keep step sensors separate. Workout overlap indicates timing only, not exercise, rest or cause. No new HealthKit reads.';
  return (
    'Read longitudinal health context across all available imported history by default. ' +
    'Specify positive calendar days or an explicit window only when the requested clinical period is narrower. ' +
    'For broad summaries choose topics and summary, weekly, or daily detail. Step sensor sums are separate, not merged totals. Measurements include heart-rate sample ranges grouped by time overlap with already imported workout intervals, not proof of exercise, rest or causation. No new HealthKit reads are performed.' +
    ' Explicit windows are [fromInclusive, toExclusive) ISO instants in an IANA time zone. Convert calendar boundaries using the requested zone.' +
    (feature === 'rag'
      ? ' Medication doseHistory supports an exact medicationName and nonnegative page with pageSize 1-20. Follow hasMore. Registration and scheduled times are not intake; absent events are unknown.' +
        (heartRate
          ? // One category per read. Short on purpose: it is sent with every turn.
            ` window.heartRate reads one heart-rate category for at most ${HEALTH_CONTEXT_HEART_RATE_MAX_DAYS} days. Categories are distinct, never substitutes; missing data is not zero. Workout heart rate needs a proven workout.`
          : '')
      : '')
  );
}

/** Describe the same tool for Conversation and Live without opening a protected reader.
 * Each call returns a fresh schema so consumers cannot mutate shared state.
 * Heart-rate categories belong to Conversation and Live turns. A fixed-period
 * Summary reuses the rag tool without them: it never reads one category, and
 * the on-device analysis context has no room for an unused field. */
export function healthContextToolDefinition(
  feature: 'disease' | 'rag' | 'visit',
  heartRate = feature === 'rag',
): HealthContextToolDefinition {
  return {
    id: appDataReads.health,
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    ...(feature === 'visit' ? { nativeToolIntegerMinimum: true } : {}),
    description: healthContextToolDescription(feature, 'top-level', heartRate),
    inputSchema: {
      type: 'object',
      properties: {
        // The parser validates an explicit positive day count; omission never inserts a time cutoff.
        days: {
          type: 'integer',
          ...(feature === 'visit' ? { minimum: 1 } : {}),
          description:
            'Positive local calendar days only for a requested relative period; omit for all available history.',
        },
        topics: {
          type: 'array',
          minItems: 1,
          maxItems: 5,
          items: { type: 'string', enum: [...HEALTH_CONTEXT_TOPICS] },
        },
        detail: { type: 'string', enum: ['summary', 'weekly', 'daily'] },
        ...{
          window: {
            type: 'object',
            description:
              'Period for selected topics: explicit ISO instant fromInclusive and toExclusive, IANA timeZone. Omit days.' +
              (feature === 'rag'
                ? ' Optional doseHistory { medicationName?: exact name, page: zero-based integer, pageSize: 1-20 } is medications-only.'
                : ''),
            properties: {
              fromInclusive: {
                type: 'string',
                ...(feature === 'visit' && {
                  description: 'Inclusive start. ' + visitTimestampHint,
                }),
              },
              toExclusive: {
                type: 'string',
                ...(feature === 'visit' && {
                  description: 'Exclusive end. ' + visitTimestampHint,
                }),
              },
              timeZone: {
                type: 'string',
                ...(feature === 'visit' && {
                  description:
                    'Use the IANA time-zone name for the requested calendar, such as Asia/Seoul, not an offset.',
                }),
              },
              ...(heartRate && {
                heartRate: {
                  type: 'string',
                  enum: [...HEALTH_CONTEXT_HEART_RATE_CATEGORIES],
                },
              }),
              ...(feature === 'rag'
                ? {
                    doseHistory: {
                      type: 'object',
                      properties: {
                        medicationName: { type: 'string' },
                        page: { type: 'integer' },
                        pageSize: { type: 'integer' },
                      },
                      required: ['page', 'pageSize'],
                      additionalProperties: false,
                    },
                  }
                : {}),
            },
            required: ['fromInclusive', 'toExclusive', 'timeZone'],
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
  };
}

/** Add Apple's existing optional integer guide to this exact tool without changing raw Live declarations or parser input. */
export function withNativeHealthDayMinimum(
  tool: EvidenceSearchTool,
): EvidenceSearchTool {
  if (
    tool.id !== appDataReads.health ||
    tool.sourceKind !== 'personal_record' ||
    tool.execution !== 'local_read_only'
  )
    return tool;
  const properties = tool.inputSchema.properties;
  if (!properties || typeof properties !== 'object' || !('days' in properties))
    return tool;
  const days = properties.days;
  if (
    !days ||
    typeof days !== 'object' ||
    !('type' in days) ||
    days.type !== 'integer'
  )
    return tool;
  return {
    ...tool,
    nativeToolIntegerMinimum: true,
    inputSchema: {
      ...tool.inputSchema,
      properties: { ...properties, days: { ...days, minimum: 1 } },
    },
  };
}
