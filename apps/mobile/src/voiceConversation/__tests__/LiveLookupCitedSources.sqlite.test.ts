import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../../memory/testSupport/mockLookupStorage';
import '../testSupport/mockLookupCallOwners';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { bindFeatureEvidenceRevalidation } from '../../aiFeatures/integration/featureServiceExecution';
import { createHealthPatternToolSource } from '../../aiFeatures/integration/healthPatternSharedTools';
import { openAiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { consent } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { lookupModels } from '../../memory/testSupport/modelLookups';
import {
  answerCitingQuestion,
  citingQuestion,
  removeCited,
  saveCitingQuestion,
  type Cited,
} from '../testSupport/citingQuestion';
import { lookupCallStore } from '../testSupport/lookupCallStore';
import { openLookupCall } from '../testSupport/openLookupCall';

// Each case opens its own synthetic database and one call.
jest.setTimeout(60_000);

const { marker, answerMarker } = citingQuestion;
const queries = [marker, 'Markersymptom', 'Markerclinic', '최근 기록'];
const signal = new AbortController().signal;
/** Six is what a lookup returns; the synthetic records fill it every time. */
const full = 6;

type Tool = Awaited<
  ReturnType<ReturnType<typeof createHealthPatternToolSource>>
>['tools'][number];
type Scope = Parameters<Tool['search']>[0]['allowedScope'];

async function ask(tool: Tool, query: string, allowedScope: Scope) {
  const batch = await tool.search({
    operationRunId: 'run',
    operationKey: query,
    input: tool.parseInput({ query })!,
    allowedScope,
    signal,
    resultLimit: full,
    maxPayloadBytes: 1_000_000,
  });
  if ('status' in batch) throw new Error(batch.status);
  return batch.items;
}

/** The record search of a typed turn, with the check of that turn. */
async function conversationLookup(kind: keyof typeof lookupModels) {
  const selected = lookupModels[kind];
  const data = await openAiFeatureLocalData();
  const registry = new LocalEvidenceReferenceRegistry();
  const { tools, execution, revalidateEvidence } = createConversationToolBundle(
    {
      data,
      registry,
      selected,
      publicSearchSucceeded: false,
      researchInputs: createResearchInputTracker(registry, data, 'synthetic'),
    },
  ).prepareExecution({ selected, operationRunId: 'run', consent });
  const tool = tools.find(({ id }) => id === ids.records)!;
  return {
    read: (query: string) => ask(tool, query, execution.allowedScope),
    current: (items: Awaited<ReturnType<typeof ask>>) =>
      revalidateEvidence(items, signal),
  };
}

/** The record search of Health Pattern Finder over a period with the visit. */
async function patternLookup() {
  const registry = new LocalEvidenceReferenceRegistry();
  const { tools } = await createHealthPatternToolSource(openAiFeatureLocalData)(
    { selected: lookupModels['in the cloud'], registry } as never,
  );
  const tool = tools.find(({ id }) => id === ids.records)!;
  const current = bindFeatureEvidenceRevalidation({ registry } as never);
  return {
    read: (query: string) =>
      ask(tool, query, {
        sourceKinds: ['personal_record'],
        timeRange: {
          fromInclusive: '2026-09-20T00:00:00.000Z',
          toExclusive: '2026-12-01T00:00:00.000Z',
        },
      }),
    current: (items: Awaited<ReturnType<typeof ask>>) => current(items, signal),
  };
}

/** Every lookup answers every way of asking, and passes its last check. */
async function everyLookup(answered: boolean) {
  const words = answered ? [...queries, answerMarker] : queries;
  const found: { by: string; query: string; count: number; text: string }[] =
    [];
  const call = await openLookupCall();
  for (const query of words) {
    // Fails when the call sends nothing.
    const { items } = await call.ask(ids.records, { query });
    const text = items.map(({ content }) => content).join('\n');
    found.push({ by: 'call', query, count: items.length, text });
  }
  call.close();
  const typed = Object.keys(lookupModels) as (keyof typeof lookupModels)[];
  for (const [by, lookup] of [
    ...(await Promise.all(
      typed.map(async kind => [kind, await conversationLookup(kind)] as const),
    )),
    ['pattern', await patternLookup()] as const,
  ])
    for (const query of words) {
      const items = await lookup.read(query);
      expect([by, query, await lookup.current(items)]).toEqual([
        by,
        query,
        true,
      ]);
      const text = items.map(({ content }) => content).join('\n');
      found.push({ by, query, count: items.length, text });
    }
  return found;
}

const lookups = ['call', ...Object.keys(lookupModels), 'pattern'];
const cited: readonly Cited[] = [
  'a heart rate from Apple Health',
  'a blood pressure from Apple Health',
  'a medication from Apple Health',
  'a dose from Apple Health',
  'a typed measurement',
];

test.each([
  { source: cited[0]!, answered: false },
  ...cited.map(source => ({ source, answered: true })),
])(
  'a question over $source is an ordinary result, answered: $answered',
  async ({ source, answered }) => {
    const store = await lookupCallStore();
    try {
      await saveCitingQuestion(store.records, source, 'visit-9');
      if (answered) await answerCitingQuestion(store.database, 'visit-9');
      const found = await everyLookup(answered);
      for (const [query, words] of [
        [marker, citingQuestion.text],
        ...(answered ? [[answerMarker, answerMarker] as const] : []),
      ] as const)
        expect(
          found
            .filter(row => row.query === query && row.text.includes(words))
            .map(({ by }) => by),
        ).toEqual(lookups);
      expect(found.filter(({ count }) => count < 2)).toEqual([]);
    } finally {
      store.close();
    }
  },
);

test.each([
  ...cited.map(source => ({ source, how: 'deleted' })),
  { source: cited[0]!, how: 'replaced by a new sample' },
])(
  'a question over $source that was $how is left out alone',
  async ({ source, how }) => {
    const store = await lookupCallStore();
    try {
      const row = await saveCitingQuestion(store.records, source, 'visit-9');
      await answerCitingQuestion(store.database, 'visit-9');
      const before = await everyLookup(true);
      await removeCited(store.records, row, how !== 'deleted');
      const after = await everyLookup(true);
      for (const { text } of after) {
        expect(text).not.toContain(marker);
        expect(text).not.toContain(answerMarker);
      }
      // Another record takes each free place.
      expect(after.map(({ count }) => count)).toEqual(
        before.map(({ count }) => count),
      );
      expect(
        await store.records.get('visit_question', citingQuestion.id),
      ).not.toBeNull();
    } finally {
      store.close();
    }
  },
);

test.each(cited)(
  'a result is refused when %s is deleted between the lookup and its use',
  async source => {
    const store = await lookupCallStore();
    try {
      const row = await saveCitingQuestion(store.records, source, 'visit-9');
      const lookup = await conversationLookup('in the cloud');
      const items = await lookup.read(marker);
      expect(items.some(i => i.content.includes(marker))).toBe(true);
      expect(await lookup.current(items)).toBe(true);
      await removeCited(store.records, row);
      expect(await lookup.current(items)).toBe(false);
    } finally {
      store.close();
    }
  },
);
