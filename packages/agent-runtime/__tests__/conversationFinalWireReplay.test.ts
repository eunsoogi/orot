import type { LanguageModelRequest } from '@orot/model-runtime';
import {
  createEuropePmcEvidenceSearchTool,
  type EvidenceBatch,
  type WorkflowOperationIdentity,
} from '../src';
import {
  ANALYSIS_RESPONSE_RESERVE,
  estimatedRequestInputTokens,
} from '../src/multiAgent/analysisContextBudget';
import { NATIVE_ENVELOPE_RESERVE } from '../src/multiAgent/nativeContextTokens';
import { planConversationWire } from '../src/multiAgent/conversationWireSizing';
import { journaledModelCall } from '../src/multiAgent/journaledModelCall';
import { rememberCompletedConversationRead } from '../src/multiAgent/nativeReadProgress';
import { canonicalJson } from '../src/multiAgent/protocol';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';
import { fixture as sizingFixture } from './conversationRequestSizingFixture';
import {
  makeProvider,
  publication,
  reference,
  workflowOptions,
} from './multiAgent-external-evidence-fixtures';
import { operationJournalFixture } from './workflow-operation-journal-fixture';

async function fixture() {
  const tool = createEuropePmcEvidenceSearchTool({
    service: { search: async () => ({ status: 'available', publications: [publication] }) },
    consent: { authorize: async () => 'authorized' },
  });
  const source = sizingFixture(true, false);
  const f = {
    ...source,
    original: {
      ...source.original,
      tools: source.original.tools!.map((declaration) => ({ ...declaration, name: tool.id })),
      messages: source.original.messages.map((message) =>
        message.role === 'assistant' && message.toolCalls
          ? { ...message, toolCalls: message.toolCalls.map((call) => ({ ...call, name: tool.id })) }
          : message,
      ),
    },
  };
  const model = makeProvider(['{}']);
  const provider = {
    ...model.provider,
    capabilities: {
      ...model.provider.capabilities,
      structuredOutput: true,
      toolCalling: true,
      requestControls: ['maxOutputTokens'] as const,
    },
  };
  const { requests } = model;
  const { journal, records } = operationJournalFixture();
  journal.loadRecordedInput = async (operationId) => {
    const row = records.get(operationId);
    return row && (row.state.status === 'ready' || row.state.status === 'completed')
      ? { operationId, input: row.input, evidenceReferences: row.refs }
      : undefined;
  };
  const evidence: EvidenceBatch = {
    items: [{ ...reference, content: 'Synthetic checked source' }],
    coverage: [
      {
        sourceKind: reference.sourceKind,
        searchedSourceIds: [reference.sourceId],
        resultLimit: 1,
        returnedCount: 1,
        gaps: [],
        truncated: false,
      },
    ],
    conflicts: [],
  };
  const originalOptions = {
    ...workflowOptions(provider, tool),
    conversationReply: true as const,
    // The actual estimated wire leaves one token less than the ordinary planning reserve.
    conversationWindowTokens:
      estimatedRequestInputTokens(f.original) +
      ANALYSIS_RESPONSE_RESERVE +
      NATIVE_ENVELOPE_RESERVE -
      1,
    operationJournal: journal,
  };
  const context = {
    options: originalOptions,
    signal: new AbortController().signal,
    currentEvidence: evidence,
    activeModelOperation: { operationKey: 'model', callIndex: 0 },
  } as unknown as RuntimeContext<{ summary: string }>;
  rememberCompletedConversationRead(context, tool.id, evidence);
  const identity = {
    operationId: 'model:call-1',
    evidenceReferences: [reference],
  };
  const { request: selected } = await planConversationWire(context, f.original, identity);
  expect(selected.tools).toBeUndefined();
  expect(selected.messages.slice(0, -1)).toEqual(f.original.messages);
  const operation: WorkflowOperationIdentity = {
    ...identity,
    input: canonicalJson({ request: selected, execution: originalOptions.execution }),
  };
  expect(await journal.loadOrCreate(operation)).toMatchObject({ status: 'ready' });
  function restored(window: number | undefined) {
    return {
      ...context,
      options: { ...originalOptions, conversationWindowTokens: window },
      finalizeForConversationSize: undefined,
      activeModelOperation: { operationKey: 'model', callIndex: 0 },
    };
  }
  const call = (
    c: RuntimeContext<{ summary: string }>,
    request: LanguageModelRequest = f.original,
  ) => journaledModelCall(c, request, c.options.consent);
  return { f, originalOptions, restored, call, requests, selected, records, identity };
}

test.each([true, false])(
  'an exact prepared final wire survives current window metadata (%s)',
  async (known) => {
    const f = await fixture();
    const resumed = f.restored(known ? f.originalOptions.conversationWindowTokens : undefined);
    const result = await f.call(resumed);
    expect(result).toMatchObject({ status: 'response' });
    expect(f.requests).toEqual([f.selected]);
    expect(resumed.finalizeForConversationSize).toBe(true);
    // The completed original operation replays; it must not generate another answer.
    expect(await f.call(f.restored(undefined))).toEqual({ ...result, liveSteeringReserved: false });
    expect(f.requests).toHaveLength(1);
  },
);

test.each(['new-required-read', 'missing-read', 'changed-source', 'changed-selection'] as const)(
  'a recorded final wire does not authorize a different route or incomplete read (%s)',
  async (mode) => {
    const f = await fixture();
    let c = f.restored(undefined);
    let request = f.f.original;
    if (mode === 'new-required-read') request = { ...request, toolChoice: 'required' };
    if (mode === 'missing-read') c.completedConversationRead = undefined;
    if (mode === 'changed-source')
      c.currentEvidence = {
        ...c.currentEvidence,
        items: [{ ...c.currentEvidence.items[0]!, evidenceRevision: 'r2' }],
      };
    if (mode === 'changed-selection')
      c = {
        ...c,
        options: { ...c.options, execution: { ...c.options.execution, modelId: 'different' } },
      };
    expect(await f.call(c, request)).toMatchObject({
      status: 'unavailable',
      errorCode: 'invalid_request',
    });
    expect(f.requests).toEqual([]);
    expect(c.finalizeForConversationSize).toBeUndefined();
  },
);
