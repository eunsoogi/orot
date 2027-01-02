import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createHealthPatternToolSource } from '../../aiFeatures/integration/healthPatternSharedTools';
import { openAiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { consent } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { lookupModels } from '../../memory/testSupport/modelLookups';
import { citingQuestion } from './citingQuestion';
import { openLookupCall } from './openLookupCall';

const { marker, answerMarker } = citingQuestion;
const queries = [marker, 'Markersymptom', 'Markerclinic', '최근 기록'];
const signal = new AbortController().signal;
/** Six is what a lookup returns; the synthetic records fill it every time. */
const full = 6;
/** Every reader that `everyLookup` asks, in its order. */
export const lookups = ['call', ...Object.keys(lookupModels), 'pattern'];

type Tool = Awaited<
  ReturnType<ReturnType<typeof createHealthPatternToolSource>>
>['tools'][number];
type Scope = Parameters<Tool['search']>[0]['allowedScope'];

async function search(tool: Tool, query: string, allowedScope: Scope) {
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
  return batch;
}

/** A lookup of a typed turn, using the same bundle as Conversation. */
export async function conversationLookup(
  kind: keyof typeof lookupModels,
  id: string = ids.records,
) {
  const selected = lookupModels[kind];
  const data = await openAiFeatureLocalData();
  const registry = new LocalEvidenceReferenceRegistry();
  const { tools, execution } = createConversationToolBundle({
    data,
    registry,
    selected,
    publicSearchSucceeded: false,
    researchInputs: createResearchInputTracker(registry, data, 'synthetic'),
  }).prepareExecution({ selected, operationRunId: 'run', consent });
  const tool = tools.find(candidate => candidate.id === id)!;
  const run = (query: string) => search(tool, query, execution.allowedScope);
  return {
    read: async (query: string) => (await run(query)).items,
    search: run,
  };
}

/** The record search of Health Pattern Finder over a period with the visit. */
async function patternLookup() {
  const registry = new LocalEvidenceReferenceRegistry();
  const { tools } = await createHealthPatternToolSource(openAiFeatureLocalData)(
    { selected: lookupModels['in the cloud'], registry } as never,
  );
  const tool = tools.find(({ id }) => id === ids.records)!;
  return {
    read: async (query: string) =>
      (
        await search(tool, query, {
          sourceKinds: ['personal_record'],
          timeRange: {
            fromInclusive: '2026-09-20T00:00:00.000Z',
            toExclusive: '2026-12-01T00:00:00.000Z',
          },
        })
      ).items,
  };
}

/** Every lookup answers every way of asking. */
export async function everyLookup(answered: boolean) {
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
      const text = items.map(({ content }) => content).join('\n');
      found.push({ by, query, count: items.length, text });
    }
  return found;
}
