import type {
  LanguageModelRequest,
  LanguageModelResponse,
  NativeContextTokenCounter,
} from '@orot/model-runtime';
import { AppleFoundationModelsProvider } from '../../provider-apple/src';
import type {
  AppleFoundationModelsNativeBridge,
  AppleNativeStreamPacket,
} from '../../provider-apple/src';
import {
  runMultiAgentWorkflow,
  withAuditedLocalStagedCompletion,
  type EvidenceBatch,
  type EvidenceSearchTool,
  type MultiAgentWorkflowOptions,
} from '../src';

import {
  coverage,
  item,
  other,
  output,
  range,
  task,
  toolId,
} from './auditedLocalStagedCompletionInputs';

type Mode =
  | 'repeat'
  | 'seed'
  | 'distinct'
  | 'raw_changed'
  | 'prose'
  | 'gap'
  | 'noncoverage'
  | 'proof_false'
  | 'deadline'
  | 'stale'
  | 'refuse'
  | 'no_fit'
  | 'unknown_count'
  | 'wrong_route'
  | 'wrong_owner'
  | 'ordinary'
  | 'no_seed'
  | 'no_coverage_seed';

export async function mounted(mode: Mode) {
  const calls: LanguageModelRequest[] = [];
  const sequence: string[] = [];
  const originals = new Map<string, LanguageModelResponse>();
  let scouts = 0,
    reads = 0;
  let current = true;
  const dispatch = (
    request: LanguageModelRequest,
    requestId: string,
    window?: number,
  ): LanguageModelResponse => {
    expect(window).toBe(8192);
    calls.push(request);
    let response: LanguageModelResponse;
    if (request.responseFormat?.name === 'staged_read_selection') {
      sequence.push('scout');
      scouts += 1;
      const choice =
        mode === 'seed' || scouts === 3
          ? mode === 'gap'
            ? 'needs_another_read'
            : 'ready_to_finalize'
          : 'read:' + toolId;
      response = output({ choice });
    } else if (request.toolChoice === 'required' || (mode === 'ordinary' && reads === 0)) {
      reads += 1;
      sequence.push('read:' + reads);
      if (mode === 'refuse' && reads === 2) {
        throw Object.assign(new Error('Synthetic refusal.'), { code: 'SAFETY_REFUSAL' });
      }
      const period = reads === 2 && mode === 'distinct' ? 'second' : 'first';
      const hint = reads === 2 && mode === 'raw_changed' ? 'FIRST' : period;
      response = {
        text: reads === 2 && mode === 'prose' ? 'Separate provider context.' : '',
        finishReason: 'tool_calls',
        toolCalls: [{ id: 'call:' + reads, name: toolId, arguments: { period: hint } }],
      };
      originals.set(requestId, response);
    } else {
      sequence.push('final');
      if (mode !== 'ordinary') {
        expect(request.responseFormat?.name).toBe('task_response');
        expect(request.tools ?? []).toHaveLength(0);
        expect(request.messages.some((message) => message.role === 'tool')).toBe(false);
        expect(
          request.messages.some(
            (message) =>
              message.role === 'user' &&
              typeof message.content === 'string' &&
              message.content.includes(item.evidenceId),
          ),
        ).toBe(true);
        if (mode === 'distinct')
          expect(JSON.stringify(request.messages)).toContain(other.evidenceId);
      } else {
        expect(request.messages).toEqual(
          expect.arrayContaining([expect.objectContaining({ role: 'tool', toolCallId: 'call:1' })]),
        );
      }
      response = output({ type: 'result', value: 'bounded', citations: [item.evidenceId] });
    }

    return response;
  };
  const bridge: AppleFoundationModelsNativeBridge = {
    async getAvailability() {
      return { status: 'available', contextWindowTokens: 8192, nativeContextAdmission: true };
    },
    generate: jest.fn(async (request, requestId, window) => dispatch(request, requestId, window)),
    cancel: jest.fn(),
    stream: jest.fn(
      async function* (request, requestId, window): AsyncIterable<AppleNativeStreamPacket> {
        yield { type: 'completed', response: dispatch(request, requestId, window) };
      },
    ),
    async retireToolCallback(requestId, callId) {
      expect(originals.get(requestId)?.toolCalls[0]?.id).toBe(callId);
      sequence.push('drain:' + callId);
      if (callId === 'call:2' && mode === 'stale') current = false;
      return callId === 'call:2' && mode === 'deadline' ? 'deadline' : 'drained';
    },
  };
  const counter: NativeContextTokenCounter = {
    requestPieces: (request) => [
      { kind: 'schema', value: request.responseFormat?.name ?? 'plain-read' },
    ],
    async countPieces(pieces) {
      return pieces.map((piece) => {
        if (piece.kind === 'schema' && piece.value === 'task_response') {
          if (mode === 'unknown_count') throw new Error('Count unavailable.');
          if (mode === 'no_fit') return 8192;
        }
        return 250;
      });
    },
  };
  const provider = Object.assign(new AppleFoundationModelsProvider(bridge), {
    contextTokenCounter: counter,
  });
  const originalRetire = provider.retireToolCallback;
  provider.retireToolCallback = jest.fn((response, id) => {
    expect([...originals.values()].some((value) => value === response)).toBe(true);
    return originalRetire(response, id);
  });
  const search = jest.fn(
    async (request: Parameters<EvidenceSearchTool['search']>[0]): Promise<EvidenceBatch> => ({
      items: request.input.period === 'second' ? [other] : [],
      conflicts: [],
      coverage: [
        {
          ...coverage,
          resultLimit: request.resultLimit,
          ...(mode === 'gap' && reads === 2 ? { gaps: ['real_gap'] } : {}),
          ...(mode === 'noncoverage' && reads === 2
            ? {
                coveredTimeRange: { ...range, toExclusive: '2026-09-20T00:00:00.000Z' },
              }
            : {}),
          ...(request.input.period === 'second'
            ? { searchedSourceIds: ['source-other'], returnedCount: 1 }
            : {}),
        },
      ],
    }),
  );
  const tool: EvidenceSearchTool = {
    id: toolId,
    description: 'Read exact local periods.',
    inputSchema: {
      type: 'object',
      required: ['period'],
      properties: { period: { type: 'string', enum: ['first', 'FIRST', 'second'] } },
    },
    parseInput: (value) =>
      value && typeof value === 'object' && 'period' in value && typeof value.period === 'string'
        ? { period: value.period.toLowerCase() }
        : undefined,
    execution: 'local_read_only',
    sourceKind: 'personal_record',
    search,
  };
  const proof = jest.fn(() => mode !== 'proof_false');
  const policyTask =
    mode === 'ordinary'
      ? { ...task, projectStreamedText: () => undefined }
      : withAuditedLocalStagedCompletion(task, {
          provider: mode === 'wrong_owner' ? new AppleFoundationModelsProvider(bridge) : provider,
          hasSufficientEvidence: (input) =>
            input.evidence.items.some((record) => record.evidenceId === item.evidenceId) &&
            !input.evidence.coverage.some((row) => row.gaps.length > 0),
          provesKnownRead: proof,
        });
  const options: MultiAgentWorkflowOptions<string> = {
    request: 'Prepare bounded evidence from the local fixture.',
    task: policyTask,
    provider,
    tools: [tool],
    consent: { authorize: async () => 'renewal_required' },
    initialEvidence: {
      items: mode === 'no_seed' ? [] : [item],
      coverage:
        mode === 'no_seed' || mode === 'no_coverage_seed'
          ? []
          : [{ ...coverage, returnedCount: 1 }],
      conflicts: [],
    },
    revalidateEvidence: async (refs) =>
      current &&
      refs.every(
        (ref) => ref.evidenceId === item.evidenceId || ref.evidenceId === other.evidenceId,
      ),
    execution: {
      operationRunId: 'synthetic-staged-completion',
      providerId: provider.id,
      modelId: 'local',
      recipient: 'local',
      remoteProcessing: false,
      allowedScope: { sourceKinds: ['personal_record'] },
      budget: {
        contextProfile: 'analysis_8k',
        contextWindowTokens: 8192,
        nativeContextAdmission: true,
        maxEvidenceItems: 8,
        maxToolCalls: 4,
        maxModelCalls: 8,
        maxResearchCycles: 1,
        maxPayloadBytes: 64 * 1024,
        maxOutputTokens: 1024,
        timeoutMs: 20_000,
      },
    },
  };
  if (mode === 'wrong_route') Object.assign(options.execution, { providerId: 'ordinary' });
  const result = await runMultiAgentWorkflow(options, {
    ...(mode === 'ordinary' ? { onTaskStreamEvent: () => undefined } : {}),
  });
  return { result, calls, sequence, search, proof, bridge };
}
