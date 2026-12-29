import type { LanguageModelProvider, LanguageModelRequest } from '@orot/model-runtime';
import {
  AppleFoundationModelsProvider,
  type AppleFoundationModelsNativeBridge,
} from '../../provider-apple/src';
import {
  bindNativeReportContext,
  DEFAULT_MULTI_AGENT_BUDGET,
  runMultiAgentWorkflow,
  type EvidenceSearchTool,
  type MultiAgentExecutionIdentity,
} from '../src';
import { coverage, item, output, task, toolId } from './auditedLocalStagedCompletionInputs';

test.each([
  ['current', 'streamed'],
  ['stale', 'streamed'],
  ['current', 'complete'],
  ['stale', 'complete'],
] as const)(
  'graph owns one exact native quote and closes callback history (%s, %s)',
  async (mode, transport) => {
    const wires: LanguageModelRequest[] = [];
    let current = true;
    const bridge: AppleFoundationModelsNativeBridge = {
      async getAvailability() {
        return { status: 'available', nativeContextAdmission: true, contextWindowTokens: 8192 };
      },
      async generate(wire) {
        wires.push(wire);
        if (wires.length === 1)
          return {
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [{ id: 'quote-callback', name: toolId, arguments: { query: 'page' } }],
          };
        if (wires.length === 2) {
          expect(wire.responseFormat?.name).toBe('ExactQuote');
          expect(wire.tools ?? []).toEqual([]);
          expect(wire.messages).toContainEqual({
            role: 'tool',
            toolCallId: 'quote-callback',
            result: { index: 0, quoteSelectionPending: true },
          });
          current = mode === 'current';
          return output({ ranges: [{ start: 0, end: 5 }] });
        }
        expect(JSON.stringify(wire.messages)).not.toContain('quote-callback');
        expect(JSON.stringify(wire.messages)).not.toContain('PRIVATE_SYNTHETIC_EXCERPT');
        return output({ type: 'result', value: 'bounded', citations: [item.evidenceId] });
      },
      async *stream(...request) {
        yield { type: 'completed', response: await bridge.generate(...request) };
      },
      cancel() {},
    };
    const native = new AppleFoundationModelsProvider(bridge);
    const provider: LanguageModelProvider = {
      id: native.id,
      kind: native.kind,
      displayName: native.displayName,
      capabilities: native.capabilities,
      generate: native.generate.bind(native),
      // The Daily handoff streams each reply through the same owner checks.
      ...(transport === 'streamed' ? { stream: native.stream.bind(native) } : {}),
    };
    const execution: MultiAgentExecutionIdentity = {
      operationRunId: 'owned-native-quote',
      providerId: provider.id,
      modelId: 'local',
      recipient: 'local',
      remoteProcessing: false,
      allowedScope: { sourceKinds: ['personal_record'] },
      budget: { ...DEFAULT_MULTI_AGENT_BUDGET, executionLimits: 'unbounded', timeoutMs: null },
    };
    bindNativeReportContext(execution, {
      route: 'on-device',
      capabilities: provider.capabilities,
      providerId: provider.id,
      modelId: execution.modelId,
    });
    const tool: EvidenceSearchTool = {
      id: toolId,
      description: 'Read metadata',
      sourceKind: 'personal_record',
      execution: 'local_read_only',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      },
      parseInput: (value) =>
        value && typeof value === 'object' && 'query' in value && typeof value.query === 'string'
          ? { query: value.query }
          : undefined,
      search: async (request) => ({
        items: [],
        conflicts: [],
        coverage: [
          {
            ...coverage,
            resultLimit: request.resultLimit,
            returnedCount: 0,
            gaps: ['quote pending'],
          },
        ],
      }),
    };
    const settled = jest.fn(async () => ({
      items: [item],
      conflicts: [],
      coverage: [{ ...coverage, returnedCount: 1 }],
    }));
    const result = await runMultiAgentWorkflow({
      execution,
      provider,
      tools: [tool],
      request: 'Synthetic report',
      task: {
        ...task,
        initialNativeToolMode: 'auto',
        nativeEvidenceProgress: 'until_unchanged',
        allowPartialEvidence: true,
      },
      consent: { authorize: async () => 'renewal_required' },
      initialEvidence: { items: [], coverage: [], conflicts: [] },
      revalidateEvidence: async () => current,
      prepareOwnedNativeReadContinuation: async () => ({
        format: {
          name: 'ExactQuote',
          schema: { type: 'object', properties: { ranges: { type: 'array' } } },
        },
        instruction: 'Select an exact range.',
        data: { text: 'PRIVATE_SYNTHETIC_EXCERPT' },
        receipt: { index: 0, quoteSelectionPending: true },
        revalidate: async () => current,
        settle: settled,
      }),
    });
    expect(result.status).toBe(mode === 'current' ? 'result' : 'stale_evidence');
    expect(wires).toHaveLength(mode === 'current' ? 3 : 2);
    expect(settled).toHaveBeenCalledTimes(mode === 'current' ? 1 : 0);
  },
);

test('cloud model with toolCalling and structuredOutput runs the same owned quote continuation', async () => {
  const wires: LanguageModelRequest[] = [];
  const provider: LanguageModelProvider = {
    id: 'synthetic-cloud',
    kind: 'openai_compatible',
    displayName: 'Synthetic Cloud',
    capabilities: {
      streaming: false,
      toolCalling: true,
      structuredOutput: true,
      inputTypes: ['text'],
      outputTypes: ['text'],
      processing: 'remote',
    },
    async generate(wire) {
      wires.push(wire);
      if (wires.length === 1)
        return {
          ok: true,
          value: {
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [{ id: 'cloud-quote', name: toolId, arguments: { query: 'page' } }],
          },
        };
      if (wires.length === 2) {
        expect(wire.responseFormat?.name).toBe('ExactQuote');
        expect(wire.tools ?? []).toEqual([]);
        return { ok: true, value: output({ ranges: [{ start: 0, end: 5 }] }) };
      }
      expect(JSON.stringify(wire.messages)).not.toContain('cloud-quote');
      return {
        ok: true,
        value: output({ type: 'result', value: 'bounded', citations: [item.evidenceId] }),
      };
    },
  };
  const execution: MultiAgentExecutionIdentity = {
    operationRunId: 'cloud-owned-quote',
    providerId: provider.id,
    modelId: 'synthetic-model',
    recipient: 'Synthetic Cloud',
    remoteProcessing: true,
    allowedScope: { sourceKinds: ['personal_record'] },
    budget: { ...DEFAULT_MULTI_AGENT_BUDGET, executionLimits: 'unbounded', timeoutMs: null },
  };
  const tool: EvidenceSearchTool = {
    id: toolId,
    description: 'Read metadata',
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    parseInput: (v) =>
      v && typeof v === 'object' && 'query' in v && typeof v.query === 'string'
        ? { query: v.query }
        : undefined,
    search: async (req) => ({
      items: [],
      conflicts: [],
      coverage: [
        { ...coverage, resultLimit: req.resultLimit, returnedCount: 0, gaps: ['quote pending'] },
      ],
    }),
  };
  const settled = jest.fn(async () => ({
    items: [item],
    conflicts: [],
    coverage: [{ ...coverage, returnedCount: 1 }],
  }));
  const result = await runMultiAgentWorkflow({
    execution,
    provider,
    tools: [tool],
    request: 'Synthetic report',
    task: {
      ...task,
      initialNativeToolMode: 'auto',
      nativeEvidenceProgress: 'until_unchanged',
      allowPartialEvidence: true,
    },
    consent: { authorize: async () => 'authorized' },
    initialEvidence: { items: [], coverage: [], conflicts: [] },
    revalidateEvidence: async () => true,
    prepareOwnedNativeReadContinuation: async () => ({
      format: {
        name: 'ExactQuote',
        schema: { type: 'object', properties: { ranges: { type: 'array' } } },
      },
      instruction: 'Select an exact range.',
      data: { text: 'PRIVATE_SYNTHETIC_EXCERPT' },
      receipt: { index: 0, quoteSelectionPending: true },
      revalidate: async () => true,
      settle: settled,
    }),
  });
  expect(result.status).toBe('result');
  expect(wires).toHaveLength(3);
  expect(settled).toHaveBeenCalledTimes(1);
});
