import { runDiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/task';
import { workflowFixture } from '../testSupport/publicWebWorkflowFixture';

test.each([
  { retired: ['public-web'] },
  { retired: ['medical-search'] },
  { retired: ['public-web', 'medical-search'] },
  { retired: [] },
])(
  'Disease rechecks retained search offers after reading an imported document ($retired)',
  async ({ retired }) => {
    const run = workflowFixture(
      true,
      runDiseaseHypothesisAnalysis,
      'current',
      true,
      true,
    );
    run.search.mockRejectedValueOnce(Error('Synthetic transient web failure'));
    const response = run.generate.getMockImplementation();
    if (!response || !run.settings)
      throw Error('Missing synthetic authorization fixture.');
    run.generate.mockImplementationOnce(async request => {
      const read = await response(request);
      for (const recipient of retired) run.settings!.retire(recipient);
      return read;
    });
    const outcome = await run.services.generateDiseaseHypotheses();
    expect(run.generate.mock.calls).toHaveLength(2);
    const revised = run.generate.mock.calls[1]?.[0];
    expect(JSON.stringify(revised?.messages)).toContain('101 mg/dL');
    const offered = revised?.tools?.map(tool => tool.name) ?? [];
    expect(offered.includes('public-web-search')).toBe(
      !retired.includes('public-web'),
    );
    expect(offered.includes('europe-pmc-publication-search')).toBe(
      !retired.includes('medical-search'),
    );
    expect(run.search).toHaveBeenCalledTimes(1);
    expect(run.literature.search).not.toHaveBeenCalled();
    // The completed personal-read receipt and exact local fact reach the next
    // wire. The independent public coverage gap keeps the stored policy closed.
    expect(revised?.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'tool',
          toolCallId: 'call-1',
          result: expect.objectContaining({ evidenceIds: ['e1'] }),
        }),
      ]),
    );
    expect(outcome).toMatchObject({
      status: 'workflow',
      result: { status: 'needs_clarification' },
    });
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
    const runner: typeof runDiseaseHypothesisAnalysis = (options, ...args) =>
      runDiseaseHypothesisAnalysis(
        {
          ...options,
          ...(journaled ? { operationJournal } : {}),
          onModelStage(stage, event) {
            if (
              stage === 'provider_wait' &&
              event === 'started' &&
              ++providerWaits === 2
            )
              run.settings!.retire('public-web');
          },
        },
        ...args,
      );
    const run = workflowFixture(true, runner, 'current', true, true);
    run.search.mockRejectedValueOnce(
      Error('Synthetic optional preflight failure'),
    );
    await run.services.generateDiseaseHypotheses();
    expect(providerWaits).toBe(2);
    expect(run.generate).toHaveBeenCalledTimes(1);
    expect(run.search).toHaveBeenCalledTimes(1);
    expect(run.literature.search).not.toHaveBeenCalled();
    if (journaled) expect(operationJournal.begin).toHaveBeenCalled();
    expect(operationJournal.complete).toHaveBeenCalledTimes(journaled ? 1 : 0);
  },
);
test('a tool absent from the wire cannot dispatch even when its consent is reenabled during the response', async () => {
  const run = workflowFixture(
    true,
    runDiseaseHypothesisAnalysis,
    'current',
    true,
    true,
  );
  run.search.mockRejectedValueOnce(
    Error('Synthetic optional preflight failure'),
  );
  const original = run.generate.getMockImplementation()!;
  run.generate
    .mockImplementationOnce(async request => {
      const reply = await original(request);
      run.settings!.retire('public-web');
      return reply;
    })
    .mockImplementationOnce(async () => {
      run.settings!.restore('public-web');
      return {
        ok: true,
        value: {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: 'made-up-web-read',
              name: 'public-web-search',
              arguments: { topics: ['blood_pressure'] },
            },
          ],
        },
      };
    });
  await run.services.generateDiseaseHypotheses();
  expect(run.generate).toHaveBeenCalledTimes(2);
  expect(
    run.generate.mock.calls[1]?.[0].tools?.some(
      tool => tool.name === 'public-web-search',
    ),
  ).toBe(false);
  expect(run.search).toHaveBeenCalledTimes(1);
  expect(run.literature.search).not.toHaveBeenCalled();
});
test('a held Apple native handoff cannot launch with a retired offered recipient', async () => {
  const { guardProviderAuthorization } =
    require('../../../../../../packages/agent-runtime/src/multiAgent/authorizedProvider') as typeof import('../../../../../../packages/agent-runtime/src/multiAgent/authorizedProvider');
  const { runAppleNativeHandoff } =
    require('../../../../../../packages/provider-apple/src/nativeHandoff') as typeof import('../../../../../../packages/provider-apple/src/nativeHandoff');
  const stock =
    require('../../../../../../packages/model-runtime/src') as typeof import('../../../../../../packages/model-runtime/src');
  const bridged = jest.fn();
  let release!: () => void;
  const available = new Promise<void>(done => {
    release = done;
  });
  let reached!: () => void;
  const checking = new Promise<void>(done => {
    reached = done;
  });
  let searchCurrent = true;
  const guarded = guardProviderAuthorization(
    {
      kind: 'language-model',
      id: 'synthetic',
      displayName: 'Synthetic',
      capabilities: {
        inputTypes: ['text'],
        streaming: false,
        toolCalling: true,
        structuredOutput: false,
      },
      async generate(_request, options) {
        reached();
        await available;
        const sent = await runAppleNativeHandoff(options ?? {}, bridged);
        return sent
          ? stock.providerSuccess({
              text: 'fixture',
              finishReason: 'complete',
              toolCalls: [],
            })
          : stock.providerFailure({
              code: 'provider_unavailable',
              message: '',
              retryable: false,
            });
      },
    },
    () => searchCurrent,
    undefined,
    true,
  );
  const pending = guarded.provider.generate({ messages: [] });
  await checking;
  searchCurrent = false;
  release();
  await expect(pending).rejects.toThrow();
  expect(guarded.wasDenied()).toBe(true);
  expect(bridged).not.toHaveBeenCalled();
});
