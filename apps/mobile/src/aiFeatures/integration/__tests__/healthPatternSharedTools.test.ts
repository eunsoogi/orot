import {
  providerSuccess,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import type { HealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { healthContextDays } from '../../../healthEvidence/healthContext/window';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  conversationToolDeclarations,
  conversationToolIds,
} from '../../../conversationTools/conversationToolDeclarations';
import { offerConversationTools } from '../../../conversationTools/conversationToolOffer';
import { conversationReadTargets } from '../../../conversationTools/conversationToolRequest';
import { HEALTH_PATTERN_CATALOG } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import type { ComputedHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import { conversationGeneratedTools } from '../conversationGeneratedTools';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { toolsFor } from '../featureServiceExecution';
import { healthPatternAnswerTask } from '../healthPatternAnswerTask';
import {
  createHealthPatternToolSource,
  healthPatternTimeRange,
} from '../healthPatternSharedTools';
import { localData } from '../testSupport/featureServiceFixtures';
import { selectedPatternServiceFixture } from '../testSupport/selectedPatternServiceFixture';
import {
  modelReply,
  modelToolCall,
  observedHealthPatternTools,
  wireToolNames,
} from '../testSupport/healthPatternToolsFixture';

test('both steps take the shared declarations, IDs, inputs and handlers, without search tools', async () => {
  const data = localData([]).data;
  const registry = new LocalEvidenceReferenceRegistry();
  const selected = {
    provider: { id: 'synthetic', capabilities: { toolCalling: true } },
    remoteProcessing: true,
  };
  const actual = await createHealthPatternToolSource(async () => data)({
    selected,
    registry,
  });
  // The same facts give another feature the same list (#3937 principle 2).
  const disease = offerConversationTools({
    feature: 'disease-possibility',
    model: { toolCalling: true, onDevice: false },
    contains: conversationReadTargets(data),
    searchConsent: [],
  });
  expect(actual.offer.offered).toEqual(disease.offered);
  const canonical = [
    ...toolsFor(undefined, data, registry, 6, true, 'rag'),
    ...conversationGeneratedTools(data, registry, undefined).tools,
  ];
  expect(actual.tools.map(tool => tool.id)).toEqual(
    disease.select(canonical).map(tool => tool.id),
  );
  expect(actual.tools.length).toBeGreaterThan(0);
  const declared = new Set<string>(
    Object.values(conversationToolDeclarations).map(tool => tool.id),
  );
  for (const tool of actual.tools) {
    expect(declared.has(tool.id)).toBe(true);
    const shared = canonical.find(candidate => candidate.id === tool.id)!;
    expect(tool).toMatchObject({
      description: shared.description,
      inputSchema: shared.inputSchema,
      execution: shared.execution,
      sourceKind: shared.sourceKind,
    });
  }
  // No existing consent covers this feature and a search recipient.
  for (const id of [conversationToolIds.web, conversationToolIds.literature]) {
    expect(actual.offer.offers(id)).toBe(false);
    expect(actual.offer.excluded).toContainEqual(
      expect.objectContaining({ id, precondition: 'search-consent' }),
    );
  }
  expect(
    actual.tools.some(tool => tool.sourceKind === 'external_medical'),
  ).toBe(false);
  // A model without native tool calls gets the same list for guided reads.
  const guided = await createHealthPatternToolSource(async () => data)({
    selected: { ...selected, provider: { id: 'synthetic', capabilities: {} } },
    registry,
  });
  expect(guided.offer.offered).toEqual(
    offerConversationTools({
      feature: 'disease-possibility',
      model: { toolCalling: false, onDevice: false },
      contains: conversationReadTargets(data),
      searchConsent: [],
    }).offered,
  );
});

test('the answer step reads through a shared tool, inside the question period, and keeps the app numbers', async () => {
  const observed = observedHealthPatternTools();
  const f = selectedPatternServiceFixture(false, {
    toolCalling: true,
    tools: observed.source,
  });
  f.generate.mockResolvedValueOnce(
    modelToolCall(appDataReads.personal, 'synthetic steps'),
  );
  f.prepare();
  expect(observed.load).not.toHaveBeenCalled();
  const result = await f.service.launch(f.question, {
    signal: f.signal,
    isCurrent: f.isCurrent,
  });
  expect(result).toMatchObject({
    status: 'ready',
    presentation: 'difference-first',
    comparison: {
      outcomeDifference: 3,
      lower: { mean: 70, count: 4 },
      upper: { mean: 73, count: 4 },
    },
  });
  expect(f.generate).toHaveBeenCalledTimes(2);
  const first = f.generate.mock.calls[0]?.[0];
  expect(wireToolNames(first)).toEqual(observed.built[0]);
  expect(wireToolNames(first)).toContain(appDataReads.personal);
  expect(observed.scopes).not.toHaveLength(0);
  for (const scope of observed.scopes)
    expect(scope.timeRange).toEqual(healthPatternTimeRange(f.window));
});

/** The app compares every record of the period itself. A read of the model that
 * returned only its best matches cannot make that comparison incomplete. */
test.each([
  [
    'a ranked read that left records out',
    { truncated: true, selectionMethod: 'ranked_retrieval' as const },
    [],
    { status: 'ready', presentation: 'difference-first' },
  ],
  [
    'a read that reports a gap',
    { gaps: ['Synthetic gap'] },
    [],
    { status: 'ready', presentation: 'difference-first' },
  ],
  ['a read with a conflict', {}, ['Synthetic conflict'], { status: 'failed' }],
])('%s', async (_name, coverage, conflicts, expected) => {
  const observed = observedHealthPatternTools();
  const f = selectedPatternServiceFixture(false, {
    toolCalling: true,
    tools: async input => {
      const shared = await observed.source(input);
      return {
        ...shared,
        tools: shared.tools.map(tool => ({
          ...tool,
          async search(request, runtime) {
            const batch = await tool.search(request, runtime);
            if ('status' in batch) return batch;
            return {
              ...batch,
              conflicts,
              coverage: batch.coverage.map(row => ({ ...row, ...coverage })),
            };
          },
        })),
      };
    },
  });
  f.generate.mockResolvedValueOnce(
    modelToolCall(appDataReads.personal, 'synthetic steps'),
  );
  f.prepare();
  await expect(
    f.service.launch(f.question, { signal: f.signal, isCurrent: f.isCurrent }),
  ).resolves.toMatchObject(expected);
  expect(f.generate).toHaveBeenCalledTimes(2);
});

test('a period-summary read inside the question period leaves the answer step able to finish', async () => {
  const read = jest.fn<
    ReturnType<HealthContextReader>,
    Parameters<HealthContextReader>
  >(async window => ({
    window,
    days: healthContextDays(window),
    quantities: [],
    medications: [],
    sleep: [],
    symptoms: { entryCount: 0, recordedDays: 0, latest: [] },
    limitations: [],
    mutationGeneration: 1,
    deletionGeneration: 0,
  }));
  const observed = observedHealthPatternTools({
    ...localData([]).data,
    readHealthContext: read,
  });
  const f = selectedPatternServiceFixture(false, {
    toolCalling: true,
    tools: observed.source,
  });
  const { fromInclusive, toExclusive } = healthPatternTimeRange(f.window);
  f.generate.mockResolvedValueOnce(
    providerSuccess<LanguageModelResponse>({
      text: '',
      toolCalls: [
        {
          id: 'call-1',
          name: appDataReads.health,
          arguments: {
            detail: 'summary',
            topics: ['activity'],
            window: { fromInclusive, toExclusive, timeZone: 'UTC' },
          },
        },
      ],
      finishReason: 'tool_calls',
    }),
  );
  f.prepare();
  await expect(
    f.service.launch(f.question, { signal: f.signal, isCurrent: f.isCurrent }),
  ).resolves.toMatchObject({
    status: 'ready',
    presentation: 'difference-first',
    comparison: { outcomeDifference: 3 },
  });
  expect(f.generate).toHaveBeenCalledTimes(2);
  expect(observed.returned).toEqual([1]);
  expect(read).toHaveBeenCalled();
  for (const [window] of read.mock.calls)
    expect(window).toMatchObject({ fromInclusive, toExclusive });
});

test('the terminal cannot replace checked sources with an injected citation', async () => {
  const f = selectedPatternServiceFixture(false);
  f.generate.mockResolvedValue(
    modelReply({
      type: 'result',
      value: { presentation: 'difference-first' },
      citations: ['other-owner-receipt'],
    }),
  );
  f.prepare();
  await expect(
    f.service.launch(f.question, { signal: f.signal, isCurrent: f.isCurrent }),
  ).resolves.toEqual({ status: 'failed' });
});

test('the answer step rejects a number the app did not compute', async () => {
  const f = selectedPatternServiceFixture(false, {
    toolCalling: true,
    tools: observedHealthPatternTools().source,
  });
  f.generate.mockResolvedValue(
    modelReply({
      type: 'result',
      value: { presentation: 'difference-first', difference: 9 },
      citations: ['e1'],
    }),
  );
  f.prepare();
  await expect(
    f.service.launch(f.question, { signal: f.signal, isCurrent: f.isCurrent }),
  ).resolves.toEqual({ status: 'failed' });
  const task = healthPatternAnswerTask(HEALTH_PATTERN_CATALOG[0]!, {
    status: 'difference',
    lower: { mean: 70 },
    upper: { mean: 73 },
    outcomeDifference: 3,
    worthwhileDifference: 0.5,
  } as unknown as ComputedHealthPattern);
  expect(
    task.validateResult({ presentation: 'difference-first', mean: 71 }, {
      request: '',
      evidence: [],
    } as never).status,
  ).toBe('invalid');
});
