import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { overviewHeartRateComparisonView } from './overviewStepChangeFact';
import { typedHeartRateMaxDays } from '../../healthEvidence/typedHeartRateWindow';
import {
  conversationHeartRateCategories,
  parseConversationHeartRateRequest,
} from './conversationHeartRateRequest';

/** The optional view keeps the existing approval category and time bounds. */
export const conversationHeartRateToolInput: Pick<
  EvidenceSearchTool,
  'description' | 'inputSchema' | 'parseInput'
> = {
  description: `Look up one specific heart-rate category for an explicit user request, for at most ${typedHeartRateMaxDays} days. For inclusive local calendar dates use the start of the first date and the start of the day after the final date, with the correct offsets. Use view=overview_heart_rate with the matching category to request the configured Overview daily mean within the approved period. Use view=${overviewHeartRateComparisonView} with ordinary_average for Overview Recent Changes across two complete local weeks. The approval must enclose the period from the start of the older week through the start of the next local day because today's partial observations can select the tracker. Use a smaller period if a general read cannot fit; never report a truncated mean. Ordinary average is a mean of eligible ordinary observations. Resting and walking average are distinct HealthKit estimates and not substitutes. Workout-associated heart rate is available only with view=overview_heart_rate for the exact approved period, without substituting the Overview display window. Never use for generic searches or infer an alternative category. The app confirms the exact proposed scope before reading.`,
  inputSchema: {
    type: 'object',
    properties: {
      category: {
        type: 'string',
        enum: [...conversationHeartRateCategories],
      },
      view: {
        type: 'string',
        enum: ['overview_heart_rate', overviewHeartRateComparisonView],
        description:
          'Read the configured daily mean or the consent-bound ordinary heart-rate comparison.',
      },
      fromInclusive: {
        type: 'string',
        description: 'Inclusive ISO instant, with offset.',
      },
      toExclusive: {
        type: 'string',
        description: 'Exclusive ISO instant, with offset.',
      },
    },
    required: ['category', 'fromInclusive', 'toExclusive'],
    additionalProperties: false,
  },
  parseInput(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const { view, ...scope } = value as Record<string, unknown>;
    if (
      view !== undefined &&
      view !== 'overview_heart_rate' &&
      view !== overviewHeartRateComparisonView
    )
      return;
    const parsed = parseConversationHeartRateRequest(scope);
    return parsed &&
      (parsed.category !== 'workout_heart_rate' ||
        view === 'overview_heart_rate') &&
      (view !== overviewHeartRateComparisonView ||
        parsed.category === 'ordinary_average')
      ? { ...parsed, ...(view ? { view } : {}) }
      : undefined;
  },
};
