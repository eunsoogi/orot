import { conversationToolDescriptions } from './conversationToolDeclarations';
import { appDataReads } from './appDataReads';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { healthNumericToolSchema } from '../healthEvidence/healthContext/numericRequest';
import {
  HEALTH_CONTEXT_HEART_RATE_CATEGORIES,
  HEALTH_CONTEXT_HEART_RATE_MAX_DAYS,
  HEALTH_CONTEXT_TOPICS,
} from '../healthEvidence/healthContext/types';

export type HealthContextToolDefinition = Pick<
  EvidenceSearchTool,
  | 'id'
  | 'sourceKind'
  | 'execution'
  | 'description'
  | 'inputSchema'
  | 'nativeToolIntegerMinimum'
>;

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
    description: conversationToolDescriptions[appDataReads.health],
    inputSchema: {
      type: 'object',
      properties: {
        // The parser validates an explicit positive day count; omission never inserts a time cutoff.
        days: {
          type: 'integer',
          description:
            'Positive local calendar days only for a requested relative period; omit for all available history.',
        },
        topics: {
          type: 'array',
          minItems: 1,
          maxItems: 5,
          items: { type: 'string', enum: [...HEALTH_CONTEXT_TOPICS] },
        },
        numeric: healthNumericToolSchema(),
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
              fromInclusive: { type: 'string' },
              toExclusive: { type: 'string' },
              timeZone: { type: 'string' },
              ...(heartRate && {
                heartRate: {
                  type: 'string',
                  enum: [...HEALTH_CONTEXT_HEART_RATE_CATEGORIES],
                  // One category per read, sent with every turn: kept short.
                  description: `One category for at most ${HEALTH_CONTEXT_HEART_RATE_MAX_DAYS} days; never a substitute for another.`,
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
