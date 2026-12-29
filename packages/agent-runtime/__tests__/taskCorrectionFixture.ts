import { providerSuccess, type LanguageModelProvider } from '@orot/model-runtime';
import { DEFAULT_MULTI_AGENT_BUDGET, type MultiAgentWorkflowOptions } from '../src';

export const reference = {
  sourceKind: 'personal_record' as const,
  sourceId: 'synthetic-record',
  sourceRevision: '1',
  evidenceId: 'synthetic-observation',
  evidenceRevision: '1',
  reviewState: 'reviewed' as const,
  effectiveTime: null,
  locator: { kind: 'structured_record' as const, recordId: 'synthetic-observation' },
};

export const response = (value: string) =>
  providerSuccess({
    text: JSON.stringify({ type: 'result', value, citations: [reference] }),
    toolCalls: [],
    finishReason: 'complete' as const,
  });

/** Exercise correction through the real graph, consent, deadline and checkpoint boundaries with synthetic responses. */
export function fixture(
  generate: LanguageModelProvider['generate'],
  omit = false,
): MultiAgentWorkflowOptions<string> {
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: 'synthetic-correction',
    displayName: 'Synthetic',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: false,
    },
    generate,
  };
  return {
    execution: {
      operationRunId: 'correction-run',
      providerId: provider.id,
      modelId: 'synthetic',
      recipient: 'device',
      remoteProcessing: false,
      allowedScope: { sourceKinds: ['personal_record'] },
      budget: { ...DEFAULT_MULTI_AGENT_BUDGET, timeoutMs: 5000 },
    },
    provider,
    request: 'Synthetic task',
    task: {
      taskType: 'synthetic',
      taskVersion: '1',
      systemPrompt: 'Synthetic task',
      resultSchema: { type: 'string' },
      createMessages: () => [{ role: 'user', content: 'Synthetic current context' }],
      validateResult: (value) =>
        value === 'valid' ? { status: 'valid', value } : { status: 'invalid', reason: 'format' },
      correctionInstructionForInvalidResult: (reason) =>
        reason === 'format' ? 'Synthetic correction instruction' : undefined,
      omitRejectedResponseForInvalidResult: (reason) => omit && reason === 'format',
    },
    initialEvidence: {
      items: [{ ...reference, content: 'Synthetic current evidence' }],
      coverage: [
        {
          sourceKind: 'personal_record',
          searchedSourceIds: ['synthetic-record'],
          gaps: [],
          truncated: false,
          resultLimit: 1,
          returnedCount: 1,
        },
      ],
      conflicts: [],
    },
    tools: [],
    consent: { authorize: async () => 'authorized' },
    revalidateEvidence: async () => true,
  };
}
