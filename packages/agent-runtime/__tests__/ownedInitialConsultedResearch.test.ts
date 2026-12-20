import type { LanguageModelRequest, LanguageModelResponse } from '@orot/model-runtime';
import { AppleFoundationModelsProvider } from '../../provider-apple/src';
import type {
  AppleFoundationModelsNativeBridge,
  AppleNativeStreamPacket,
} from '../../provider-apple/src';
import {
  MAX_MULTI_AGENT_BUDGET,
  runMultiAgentWorkflow,
  type EvidenceBatch,
  type EvidenceItem,
  type EvidenceSearchTool,
  type MultiAgentWorkflowOptions,
} from '../src';
import { item, other, output, task, toolId } from './auditedLocalStagedCompletionInputs';
const docId = 'local-medical-documents';
const externalId = 'unapproved-public-lookup';
const health = { ...item, content: 'Unqualified synthetic health data.' };
const document = { ...other, content: 'Protected synthetic exam record.' };
function batch(items: readonly EvidenceItem[], gap?: 'partial' | 'unavailable'): EvidenceBatch {
  return {
    items,
    coverage: [
      {
        sourceKind: 'personal_record',
        searchedSourceIds: items.map((record) => record.sourceId),
        gaps: gap ? [gap === 'partial' ? 'missing_test_range' : 'local_read_unavailable'] : [],
        ...(gap === 'unavailable' ? { unavailable: true as const } : {}),
        truncated: false,
        resultLimit: 8,
        returnedCount: items.length,
      },
    ],
    conflicts: [],
  };
}
type Mode =
  | 'document-only'
  | 'administrative-health'
  | 'healthy'
  | 'partial'
  | 'unavailable'
  | 'retired'
  | 'deleted-before-scout'
  | 'refusal'
  | 'no-alternative';
async function run(mode: Mode) {
  let current = true;
  let pulled = false;
  let emptyChecks = 0;
  let healthChecks = 0;
  const calls: LanguageModelRequest[] = [];
  const events: string[] = [];
  const originals = new Map<string, LanguageModelResponse>();
  const dispatch = (wire: LanguageModelRequest, requestId: string) => {
    calls.push(wire);
    const text = JSON.stringify(wire.messages);
    const mayRead = wire.responseFormat?.name === 'staged_read_selection';
    if (mayRead) {
      events.push('scout');
      expect(text).not.toContain(health.content);
      expect(text).not.toContain(externalId);
      expect(text).not.toContain(toolId);
      expect(wire.tools ?? []).toHaveLength(0);
      return output({ choice: pulled ? 'ready_to_finalize' : 'read:' + docId });
    }
    if (wire.toolChoice === 'required') {
      events.push('handoff');
      expect(wire.tools?.map((tool) => tool.name)).toEqual([docId]);
      const response: LanguageModelResponse = {
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [{ id: 'document-callback', name: docId, arguments: {} }],
      };
      originals.set(requestId, response);
      return response;
    }
    events.push('writer');
    expect(wire.tools ?? []).toHaveLength(0);
    expect(text).toContain(
      mode === 'healthy' || mode === 'refusal' ? health.content : document.content,
    );
    expect(wire.messages.some((message) => message.role === 'tool')).toBe(false);
    if (mode === 'refusal')
      throw Object.assign(new Error('Synthetic refusal.'), { code: 'SAFETY_REFUSAL' });
    return output({ type: 'result', value: 'bounded' });
  };
  const retire = jest.fn(async (requestId: string, callId: string) => {
    expect(originals.get(requestId)?.toolCalls[0]?.id).toBe(callId);
    events.push('drain');
    return 'drained' as const;
  });
  const bridge: AppleFoundationModelsNativeBridge = {
    async getAvailability() {
      return { status: 'available', contextWindowTokens: 8192, nativeContextAdmission: true };
    },
    generate: async (wire, id) => dispatch(wire, id),
    async *stream(wire, id): AsyncIterable<AppleNativeStreamPacket> {
      yield { type: 'completed', response: dispatch(wire, id) };
    },
    cancel: jest.fn(),
    retireToolCallback: retire,
  };
  const provider = Object.assign(new AppleFoundationModelsProvider(bridge), {
    contextTokenCounter: {
      requestPieces: () => [{ kind: 'text' as const, text: 'bounded' }],
      countPieces: async (pieces: readonly unknown[]) => pieces.map(() => 100),
    },
  });
  const tool = (
    id: string,
    search: EvidenceSearchTool['search'],
    external = false,
  ): EvidenceSearchTool => ({
    id,
    inputSchema: { type: 'object', additionalProperties: false },
    description: 'Fixture source.',
    execution: external ? 'external_read_only' : 'local_read_only',
    sourceKind: external ? 'external_medical' : 'personal_record',
    parseInput: (value) => (typeof value === 'object' && value !== null ? {} : undefined),
    search,
  });
  const external = jest.fn(async () => batch([]));
  const healthTool = tool(toolId, async () => {
    events.push('health-read');
    if (mode === 'retired') current = false;
    const rows = ['healthy', 'refusal', 'administrative-health', 'deleted-before-scout'].includes(
      mode,
    )
      ? [health]
      : [];
    return batch(rows, mode === 'partial' || mode === 'unavailable' ? mode : undefined);
  });
  const documentTool = tool(docId, async (request) => {
    events.push('document-read');
    expect(request.operationKey).toBe('tool-2');
    expect(request.allowedScope.sourceKinds).toEqual(['personal_record', 'external_medical']);
    pulled = true;
    const found = batch([document]);
    return {
      ...found,
      coverage: found.coverage.map((row) => ({ ...row, resultLimit: request.resultLimit })),
    };
  });
  const options: MultiAgentWorkflowOptions = {
    request: 'Prepare a bounded report from approved data.',
    task: {
      ...task,
      stagedNativeAnalysis: true,
      closedNativeAnalysisScout: true,
      evidenceAwareNativeScout: true,
      retireStagedNativeCallback: true,
      stagedConsultedResult: {
        initialLocalRead: { toolId, input: {} },
        ownsSource: (row, id) =>
          (id === toolId && row.evidenceId === health.evidenceId) ||
          (id === docId && row.evidenceId === document.evidenceId),
        provesFinalAfterRead: () => mode === 'healthy' || mode === 'refusal',
        adapt: (request) => ({
          request,
          decode: (value) => (value === 'bounded' ? { answerKind: 'grounded' } : undefined),
        }),
      },
      validateResult: (value) =>
        typeof value === 'object' && value !== null
          ? { status: 'valid', value }
          : { status: 'invalid', reason: 'Expected a bound document result.' },
    },
    provider,
    tools: [
      healthTool,
      ...(mode === 'no-alternative' ? [] : [documentTool]),
      tool(externalId, external, true),
    ],
    consent: { authorize: async () => 'renewal_required' },
    initialEvidence: batch([]),
    async revalidateEvidence(refs) {
      if (!refs.length) emptyChecks += 1;
      if (refs.some((ref) => ref.evidenceId === health.evidenceId)) healthChecks += 1;
      return current && !(mode === 'deleted-before-scout' && healthChecks >= 2);
    },
    execution: {
      operationRunId: 'synthetic-consulted-research',
      providerId: provider.id,
      modelId: 'local',
      recipient: 'local',
      remoteProcessing: false,
      allowedScope: { sourceKinds: ['personal_record', 'external_medical'] },
      budget: {
        ...MAX_MULTI_AGENT_BUDGET,
        maxToolCalls: 4,
        maxEvidenceItems: 8,
        maxModelCalls: 7,
        contextProfile: 'analysis_8k',
        contextWindowTokens: 8192,
        nativeContextAdmission: true,
      },
    },
  };
  const result = await runMultiAgentWorkflow(options);
  expect(external).not.toHaveBeenCalled();
  return { result, events, calls, retire, emptyChecks, healthChecks };
}
test.each(['document-only', 'administrative-health'] as const)(
  'only a checked insufficient read can return to bounded document research: %s',
  async (mode) => {
    const tested = await run(mode);
    expect(tested.events).toEqual([
      'health-read',
      'scout',
      'handoff',
      'document-read',
      'drain',
      'scout',
      'writer',
    ]);
    expect(tested.result).toMatchObject({
      status: 'result',
      citations: [expect.objectContaining({ evidenceId: document.evidenceId })],
    });
    expect(tested.calls).toHaveLength(4);
    expect(tested.retire).toHaveBeenCalledTimes(1);
    expect(tested.emptyChecks).toBeGreaterThan(1);
    if (mode === 'administrative-health') expect(tested.healthChecks).toBeGreaterThan(2);
  },
);
test.each(['partial', 'unavailable', 'retired', 'deleted-before-scout', 'no-alternative'] as const)(
  'an ineligible read does not trigger alternate provider dispatch: %s',
  async (mode) => {
    const tested = await run(mode);
    expect(tested.events).toEqual(['health-read']);
    expect(tested.result.status).not.toBe('result');
    expect(tested.calls).toHaveLength(0);
  },
);
test.each(['healthy', 'refusal'] as const)(
  'the qualified owned writer has no scout or fallback: %s',
  async (mode) => {
    const tested = await run(mode);
    expect(tested.events).toEqual(['health-read', 'writer']);
    expect(tested.retire).not.toHaveBeenCalled();
    if (mode === 'healthy') expect(tested.result.status).toBe('result');
    else
      expect(tested.result).toMatchObject({
        status: 'unavailable',
        providerErrorCode: 'safety_refusal',
      });
  },
);
