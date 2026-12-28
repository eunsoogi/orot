import type { LanguageModelRequest } from '@orot/model-runtime';
import { DEFAULT_MULTI_AGENT_BUDGET } from '../src/multiAgent/contracts';

export const initial = {
  messages: [
    { role: 'system', content: 'Use only provided facts and cite them.' },
    { role: 'user', content: 'Summarize the marked entries.' },
  ],
  tools: [{ name: 'find_facts', description: 'Find exact facts', inputSchema: { type: 'object' } }],
  responseFormat: { name: 'summary', schema: { type: 'object' } },
} satisfies LanguageModelRequest;

export function followUp(repetitions: number): LanguageModelRequest {
  return {
    ...initial,
    messages: [
      ...initial.messages,
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'one', name: 'find_facts', arguments: {} }],
      },
      {
        role: 'tool',
        toolCallId: 'one',
        result: { source: 'ref-1', summary: '증거 '.repeat(repetitions) },
      },
    ],
  };
}

export const execution = {
  operationRunId: 'analysis-run',
  providerId: 'synthetic-provider',
  modelId: 'synthetic-model',
  recipient: 'synthetic-recipient',
  remoteProcessing: true,
  allowedScope: { sourceKinds: [] },
  budget: {
    ...DEFAULT_MULTI_AGENT_BUDGET,
    executionLimits: 'unbounded',
    contextProfile: 'analysis_8k',
  },
} as const;
