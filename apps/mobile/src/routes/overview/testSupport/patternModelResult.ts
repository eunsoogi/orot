import { providerSuccess } from '@orot/model-runtime';

export const modelResult = (value: unknown, citations: string[] = []) =>
  providerSuccess({
    text: JSON.stringify({ type: 'result', value, citations }),
    toolCalls: [],
    finishReason: 'complete' as const,
  });
