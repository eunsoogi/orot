import {
  DEFAULT_MULTI_AGENT_BUDGET,
  runMultiAgentWorkflow,
  type EvidenceSearchTool,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import {
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import {
  evidence,
  reference,
} from '../../../diseaseHypotheses/testSupport/taskTestSupport';
import {
  ragConversationTask,
  type GroundedRagAnswer,
} from '../../../ragConversation/task';

const LOCAL = 'local-medical-documents';
const WEB = 'public-web-search';
const MEDICAL = 'europe-pmc-publication-search';

function readTool(
  id: string,
  execution: EvidenceSearchTool['execution'],
): EvidenceSearchTool & { search: jest.Mock } {
  return {
    id,
    execution,
    sourceKind:
      execution === 'local_read_only' ? 'personal_record' : 'external_medical',
    description: `Read synthetic ${id}.`,
    inputSchema: { type: 'object', properties: {} },
    parseInput: () => ({}),
    search: jest.fn(async () => evidence),
  };
}

/** A real workflow over one local and two external reads. The first reply asks
 * for the local read; each later wire shows which external reads are offered. */
function offerFixture(
  extra: Partial<MultiAgentWorkflowOptions<GroundedRagAnswer>> = {},
) {
  const retired = new Set<string>();
  const web = readTool(WEB, 'external_read_only');
  const medical = readTool(MEDICAL, 'external_read_only');
  const local = readTool(LOCAL, 'local_read_only');
  const read = (name: string) =>
    providerSuccess({
      text: '',
      finishReason: 'tool_calls' as const,
      toolCalls: [{ id: `read-${name}`, name, arguments: {} }],
    });
  let requests = 0;
  const generate = jest.fn(async (_request: LanguageModelRequest) =>
    ++requests === 1
      ? read(LOCAL)
      : providerSuccess({
          text: JSON.stringify({
            type: 'result',
            value: { answerKind: 'grounded', answer: '기록을 확인했어요.' },
            citations: [reference.evidenceId],
          }),
          finishReason: 'complete' as const,
          toolCalls: [],
        }),
  );
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: 'synthetic',
    displayName: 'Synthetic',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: true,
    },
    generate,
  };
  const run = () =>
    runMultiAgentWorkflow<GroundedRagAnswer>({
      execution: {
        operationRunId: 'synthetic-offer',
        providerId: provider.id,
        modelId: 'synthetic',
        recipient: 'synthetic',
        remoteProcessing: true,
        allowedScope: { sourceKinds: ['personal_record', 'external_medical'] },
        budget: { ...DEFAULT_MULTI_AGENT_BUDGET, timeoutMs: null },
      },
      provider,
      task: ragConversationTask,
      request: '기록을 알려 주세요',
      initialEvidence: { items: [], coverage: [], conflicts: [] },
      tools: [local, web, medical],
      consent: { authorize: async () => 'authorized' },
      refreshExternalToolOffers: async ids =>
        new Map(ids.map(id => [id, () => !retired.has(id)])),
      ...extra,
    });
  return { run, read, generate, local, web, medical, retired };
}

test.each([
  { gone: [WEB] },
  { gone: [MEDICAL] },
  { gone: [WEB, MEDICAL] },
  { gone: [] },
])(
  'external offers are rechecked on the next request after a local read ($gone)',
  async ({ gone }) => {
    const f = offerFixture();
    f.local.search.mockImplementationOnce(async () => {
      for (const id of gone) f.retired.add(id);
      return evidence;
    });
    await f.run();
    expect(f.generate).toHaveBeenCalledTimes(2);
    const next = f.generate.mock.calls[1]![0];
    // The completed personal read still reaches the next wire.
    expect(JSON.stringify(next.messages)).toContain(evidence.items[0]!.content);
    const offered = next.tools?.map(tool => tool.name) ?? [];
    expect(offered.includes(WEB)).toBe(!gone.includes(WEB));
    expect(offered.includes(MEDICAL)).toBe(!gone.includes(MEDICAL));
    expect(f.web.search).not.toHaveBeenCalled();
    expect(f.medical.search).not.toHaveBeenCalled();
  },
);

test('a private scout rebuilds the exact advertised list and fails closed if a retained witness later retires', async () => {
  const { bindModelToolOfferMessage, prepareModelToolOffers } =
    require('../../../../../../packages/agent-runtime/src/multiAgent/modelToolOffers') as typeof import('../../../../../../packages/agent-runtime/src/multiAgent/modelToolOffers');
  const request = {
    messages: [
      { role: 'system' as const, content: 'Local and two external names' },
    ],
  };
  bindModelToolOfferMessage(
    request,
    [
      'local-medical-documents',
      'public-web-search',
      'europe-pmc-publication-search',
    ],
    names => names.join(','),
  );
  let medicalLive = true;
  const options = {
    tools: ['public-web-search', 'europe-pmc-publication-search'].map(id => ({
      id,
      execution: 'external_read_only',
    })),
    refreshExternalToolOffers: jest.fn(
      async () =>
        new Map([
          ['public-web-search', () => false],
          ['europe-pmc-publication-search', () => medicalLive],
        ]),
    ),
  };
  const scoped = await prepareModelToolOffers(
    options as unknown as Parameters<typeof prepareModelToolOffers>[0],
    request,
    new AbortController().signal,
  );
  expect(scoped?.request.messages[0]).toMatchObject({
    role: 'system',
    content: 'local-medical-documents,europe-pmc-publication-search',
  });
  expect(scoped?.request.tools).toBeUndefined();
  expect(scoped?.current?.()).toBe(true);
  medicalLive = false;
  expect(scoped?.current?.()).toBe(false);
});

test.each([false, true])(
  'an offered grant lost at actual adapter entry blocks dispatch (journal=%s)',
  async journaled => {
    const operationJournal = {
      loadOrCreate: jest.fn(async () => ({
        status: 'ready' as const,
        revision: 1,
      })),
      begin: jest.fn(async () => ({
        status: 'claimed' as const,
        claim: 'synthetic-claim',
      })),
      complete: jest.fn(async () => true),
    };
    let providerWaits = 0;
    const f = offerFixture({
      ...(journaled ? { operationJournal } : {}),
      onModelStage(stage, event) {
        if (
          stage === 'provider_wait' &&
          event === 'started' &&
          ++providerWaits === 2
        )
          f.retired.add(WEB);
      },
    });
    await f.run();
    expect(providerWaits).toBe(2);
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(f.web.search).not.toHaveBeenCalled();
    expect(f.medical.search).not.toHaveBeenCalled();
    expect(operationJournal.complete).toHaveBeenCalledTimes(journaled ? 1 : 0);
  },
);

test('a tool absent from the wire cannot dispatch even when its consent returns during the response', async () => {
  const f = offerFixture();
  f.local.search.mockImplementationOnce(async () => {
    f.retired.add(WEB);
    return evidence;
  });
  f.generate
    .mockImplementationOnce(async () => f.read(LOCAL))
    .mockImplementationOnce(async () => {
      f.retired.delete(WEB);
      return f.read(WEB);
    });
  await f.run();
  expect(f.generate).toHaveBeenCalledTimes(2);
  expect(
    f.generate.mock.calls[1]![0].tools?.some(tool => tool.name === WEB),
  ).toBe(false);
  expect(f.web.search).not.toHaveBeenCalled();
  expect(f.medical.search).not.toHaveBeenCalled();
});

test.each([false, true])(
  'an offered tool that the model asks for runs only while its grant stands (withdrawn=%s)',
  async withdrawn => {
    const f = offerFixture();
    f.generate
      .mockImplementationOnce(async () => f.read(LOCAL))
      .mockImplementationOnce(async () => {
        if (withdrawn) f.retired.add(WEB);
        return f.read(WEB);
      });
    await f.run();
    const offered = f.generate.mock.calls[1]![0].tools?.map(tool => tool.name);
    expect(offered).toContain(WEB);
    expect(f.web.search).toHaveBeenCalledTimes(withdrawn ? 0 : 1);
  },
);
