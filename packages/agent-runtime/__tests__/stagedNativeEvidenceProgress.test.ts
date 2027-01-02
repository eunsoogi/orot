import type {
  LanguageModelRequest,
  LanguageModelResponse,
  NativeContextTokenCounter,
} from '@orot/model-runtime';
import { AppleFoundationModelsProvider } from '../../provider-apple/src';
import type { AppleFoundationModelsNativeBridge } from '../../provider-apple/src';
import { DEFAULT_MULTI_AGENT_BUDGET, runMultiAgentWorkflow, type EvidenceSearchTool } from '../src';
import { coverage, item, output, task, toolId } from './auditedLocalStagedCompletionInputs';

test.each(['current', 'stale', 'deadline', 'selective', 'unreadable', 'cached'] as const)(
  'the bounded native writer follows the exact last checked drain (%s)',
  async (mode) => {
    const calls: LanguageModelRequest[] = [];
    const order: string[] = [];
    const leases = new Map<string, string>();
    let reads = 0;
    let scouts = 0;
    let current = true;
    const selective = mode === 'selective';
    let enterDrain!: () => void;
    let releaseDrain!: () => void;
    const entered = new Promise<void>((resolve) => {
      enterDrain = resolve;
    });
    const released = new Promise<void>((resolve) => {
      releaseDrain = resolve;
    });
    const dispatch = (request: LanguageModelRequest, id: string): LanguageModelResponse => {
      calls.push(request);
      if (request.responseFormat?.name === 'staged_read_selection') {
        order.push('scout');
        scouts++;
        // An unreadable choice after a checked read still reaches the writer.
        if (mode === 'unreadable' && scouts === 2) return output({ choice: 'unknown' });
        return output({
          choice: scouts <= (mode === 'cached' ? 3 : 2) ? 'read:' + toolId : 'ready_to_finalize',
        });
      }
      if (request.toolChoice === 'required') {
        const callId = 'read-' + ++reads;
        order.push(callId);
        leases.set(id, callId);
        return {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: callId,
              name: toolId,
              arguments: { period: String(mode === 'cached' && reads === 3 ? 2 : reads) },
            },
          ],
        };
      }
      order.push('writer');
      expect(request.tools ?? []).toEqual([]);
      expect(request.messages.some((message) => message.role === 'tool')).toBe(false);
      expect(JSON.stringify(request.messages)).toContain(item.evidenceId);
      return output({ type: 'result', value: 'bounded', citations: [item.evidenceId] });
    };
    const bridge: AppleFoundationModelsNativeBridge = {
      async getAvailability() {
        return {
          status: 'available',
          contextWindowTokens: selective ? 4096 : 8192,
          nativeContextAdmission: !selective,
        };
      },
      async generate(request, id) {
        return dispatch(request, id);
      },
      async *stream(request, id) {
        yield { type: 'completed', response: dispatch(request, id) };
      },
      cancel: jest.fn(),
      async retireToolCallback(id, callId) {
        expect(leases.get(id)).toBe(callId);
        leases.delete(id);
        order.push('drain:' + callId);
        if (callId === 'read-2') {
          enterDrain();
          await released;
          if (mode === 'deadline') return 'deadline';
          if (mode === 'stale') current = false;
        }
        return 'drained';
      },
    };
    const counter: NativeContextTokenCounter = {
      requestPieces: (request) => [
        { kind: 'schema', value: request.responseFormat?.name ?? 'plain-read' },
      ],
      countPieces: async (pieces) => pieces.map(() => 250),
    };
    const provider = Object.assign(new AppleFoundationModelsProvider(bridge), {
      contextTokenCounter: counter,
    });
    const tool: EvidenceSearchTool = {
      id: toolId,
      description: 'Read a checked record.',
      sourceKind: 'personal_record',
      execution: 'local_read_only',
      inputSchema: {
        type: 'object',
        properties: { period: { type: 'string' } },
        required: ['period'],
      },
      parseInput: (value) =>
        value && typeof value === 'object' && 'period' in value && typeof value.period === 'string'
          ? { period: value.period }
          : undefined,
      async search(request) {
        order.push('search:' + String(request.input.period));
        return {
          items: [item],
          conflicts: [],
          coverage: [{ ...coverage, resultLimit: request.resultLimit, returnedCount: 1 }],
        };
      },
    };
    const pending = runMultiAgentWorkflow({
      request: 'Generate a bounded report.',
      provider,
      task: {
        ...task,
        ...(selective
          ? {
              stageNativeInitialReadOnBudgetOverflow: true,
              stageNativeRevisionOnBudgetOverflow: true,
              requiredToolEvidenceKinds: ['personal_record'],
              createMessages: (
                input: Parameters<typeof task.createMessages>[0],
                phase?: 'native_scout',
              ) =>
                phase !== 'native_scout' && input.research?.canRequestEvidence
                  ? [{ role: 'user' as const, content: 'Synthetic dense input. '.repeat(3000) }]
                  : task.createMessages(input),
            }
          : { stagedNativeAnalysis: true }),
        closedNativeAnalysisScout: true,
        nativeEvidenceProgress: 'until_unchanged',
        retireStagedNativeCallback: true,
      },
      tools: [tool],
      consent: { authorize: async () => 'renewal_required' },
      initialEvidence: { items: [], coverage: [], conflicts: [] },
      revalidateEvidence: async () => current,
      execution: {
        operationRunId: 'synthetic-progress',
        providerId: provider.id,
        modelId: 'local',
        recipient: 'local',
        remoteProcessing: false,
        allowedScope: { sourceKinds: ['personal_record'] },
        budget: {
          ...DEFAULT_MULTI_AGENT_BUDGET,
          contextProfile: 'analysis_8k',
          contextWindowTokens: selective ? 4096 : 8192,
          ...(selective ? {} : { nativeContextAdmission: true }),
          executionLimits: 'unbounded',
          timeoutMs: null,
        },
      },
    });
    if (mode === 'unreadable') {
      await expect(pending).resolves.toMatchObject({ status: 'result', value: 'bounded' });
      expect(order).toEqual(['scout', 'read-1', 'search:1', 'drain:read-1', 'scout', 'writer']);
      return;
    }
    const observed = await Promise.race([
      entered.then(() => 'drain'),
      pending.then((result) => result.status),
    ]);
    try {
      expect(observed).toBe('drain');
      expect(calls).toHaveLength(4);
    } finally {
      releaseDrain();
    }
    const result = await pending;
    expect(order).toEqual([
      'scout',
      'read-1',
      'search:1',
      'drain:read-1',
      'scout',
      'read-2',
      'search:2',
      'drain:read-2',
      ...(mode === 'current' || selective
        ? ['scout', 'writer']
        : mode === 'cached'
          ? ['scout', 'read-3', 'drain:read-3', 'writer']
          : []),
    ]);
    expect(result.status).toBe(
      mode === 'current' || selective || mode === 'cached'
        ? 'result'
        : mode === 'stale'
          ? 'stale_evidence'
          : 'unavailable',
    );
    if (mode === 'current' || selective) expect(result.checkpoint.modelCalls).toBe(6);
    if (mode === 'cached') expect(result.checkpoint.modelCalls).toBe(7);
    expect(leases.size).toBe(0);
  },
);
