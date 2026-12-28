import {
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type NativeContextTokenCounter,
  type NativeContextTokenSource,
} from '@orot/model-runtime';
import {
  DEFAULT_MULTI_AGENT_BUDGET,
  runMultiAgentWorkflow,
  type EvidenceSearchTool,
  type MultiAgentWorkflowOptions,
} from '../src';
import { coverage, item, output, task, toolId } from './auditedLocalStagedCompletionInputs';

function makeCounter(): NativeContextTokenCounter {
  return {
    requestPieces: (request) => [
      { kind: 'prompt', text: JSON.stringify(request.messages) },
      ...(request.responseFormat
        ? [{ kind: 'schema' as const, value: request.responseFormat.schema }]
        : []),
    ],
    countPieces: async (pieces) => pieces.map(() => 64),
  };
}

function makeStagedProvider(
  remote: boolean,
  options: { withRetire?: boolean; contextWindowTokens?: number } = {},
) {
  const requests: LanguageModelRequest[] = [];
  const retired: string[] = [];
  const provider: NativeContextTokenSource = {
    kind: 'language-model',
    id: remote ? 'synthetic-cloud-provider' : 'synthetic-local-provider',
    displayName: 'Synthetic Staged Provider',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: true,
      toolCalling: true,
      processing: remote ? 'remote' : 'on-device',
      contextWindowTokens: options.contextWindowTokens ?? 8192,
    },
    contextTokenCounter: makeCounter(),
    ...(options.withRetire !== false && {
      retireToolCallback: async (_response, callId) => {
        retired.push(callId);
        return 'drained' as const;
      },
    }),
    async generate(request) {
      requests.push(request);
      if (request.responseFormat?.name === 'staged_read_selection') {
        return providerSuccess(output({ choice: 'read:' + toolId }));
      }
      if (request.toolChoice === 'required') {
        return providerSuccess({
          text: '',
          toolCalls: [{ id: 'call-1', name: toolId, arguments: { detail: 'summary' } }],
          finishReason: 'tool_calls' as const,
        });
      }
      return providerSuccess(
        output({ type: 'result', value: 'bounded', citations: [item.evidenceId] }),
      );
    },
  };
  return { provider: provider as LanguageModelProvider, requests, retired };
}

function makeOptions(
  provider: LanguageModelProvider,
  remote: boolean,
  authorize: () => Promise<'authorized' | 'renewal_required'>,
): MultiAgentWorkflowOptions<string> {
  const tool: EvidenceSearchTool = {
    id: toolId,
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description: 'Read synthetic health records',
    inputSchema: { type: 'object', properties: { detail: { type: 'string' } } },
    parseInput: (input) =>
      input && typeof input === 'object' ? (input as { detail: string }) : {},
    search: async () => ({
      items: [item],
      coverage: [{ ...coverage, returnedCount: 1 }],
      conflicts: [],
    }),
  };
  return {
    provider,
    request: 'Review synthetic possibilities',
    initialEvidence: { items: [], coverage: [], conflicts: [] },
    tools: [tool],
    consent: { authorize },
    revalidateEvidence: async () => true,
    execution: {
      operationRunId: 'synthetic-parity-run',
      providerId: provider.id,
      modelId: 'synthetic-8k-model',
      recipient: remote ? 'synthetic-cloud-recipient' : 'on-device',
      remoteProcessing: remote,
      allowedScope: { sourceKinds: ['personal_record'] },
      budget: {
        ...DEFAULT_MULTI_AGENT_BUDGET,
        contextProfile: 'analysis_8k',
        contextWindowTokens: 8192,
        nativeContextAdmission: true,
      },
    },
    task: {
      ...task,
      stagedNativeAnalysis: true,
      closedNativeAnalysisScout: true,
      retireStagedNativeCallback: true,
      prepareStagedInitialLocalRead: true,
      proveStagedRepeatedRead: (batch) => (batch.items.length ? 'proved' : undefined),
    },
  };
}

test('synthetic cloud model with same 8K window and capabilities matches on-device staged reads', async () => {
  const local = makeStagedProvider(false);
  const cloud = makeStagedProvider(true);
  const cloudConsent = jest.fn(async () => 'authorized' as const);

  const localResult = await runMultiAgentWorkflow(
    makeOptions(local.provider, false, async () => 'authorized'),
    { signal: new AbortController().signal },
  );
  const cloudResult = await runMultiAgentWorkflow(makeOptions(cloud.provider, true, cloudConsent), {
    signal: new AbortController().signal,
  });

  expect(localResult.status).toBe('result');
  expect(cloudResult.status).toBe('result');
  if (localResult.status !== 'result' || cloudResult.status !== 'result') return;
  expect(cloudResult.value).toEqual(localResult.value);
  expect(cloudResult.citations).toEqual(localResult.citations);
  expect(cloud.requests).toEqual(local.requests);
  expect(cloudConsent).toHaveBeenCalledTimes(cloud.requests.length);
});

test('synthetic cloud model without consent is refused and receives no records', async () => {
  const cloud = makeStagedProvider(true);
  const denied = jest.fn(async () => 'renewal_required' as const);

  const result = await runMultiAgentWorkflow(makeOptions(cloud.provider, true, denied), {
    signal: new AbortController().signal,
  });

  expect(result.status).toBe('consent_required');
  expect(cloud.requests).toHaveLength(0);
  expect(denied).toHaveBeenCalledTimes(1);
});

test('staged callback drain refuses a model without retireToolCallback when retirement is required', async () => {
  const cloudWithoutRetire = makeStagedProvider(true, { withRetire: false });
  const options = makeOptions(cloudWithoutRetire.provider, true, async () => 'authorized');
  const taskWithoutPrepare = {
    ...options.task,
    prepareStagedInitialLocalRead: undefined,
  };

  const result = await runMultiAgentWorkflow(
    { ...options, task: taskWithoutPrepare },
    { signal: new AbortController().signal },
  );

  expect(result.status).toBe('unavailable');
});
