import type { LanguageModelResponse } from '@orot/model-runtime';
import { reportObservation } from './dailyReportFailureStageFixtures';

export const priorDayObservation = {
  ...reportObservation,
  id: 'synthetic-prior-day-observation',
  effectiveAt: '2034-12-31T08:00:00Z',
  recordedAt: '2034-12-31T08:00:00Z',
  ingestedAt: '2034-12-31T08:00:00Z',
};

export const toolReply = (
  id: string,
  name: string,
  args: Record<string, unknown>,
): { ok: true; value: LanguageModelResponse } => ({
  ok: true,
  value: {
    text: '',
    finishReason: 'tool_calls',
    toolCalls: [{ id, name, arguments: args as never }],
  },
});
