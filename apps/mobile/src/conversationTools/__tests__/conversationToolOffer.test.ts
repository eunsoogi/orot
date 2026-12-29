import { createConversationToolBundle } from '../conversationToolBundle';
import { toolCallingModel } from '../testSupport/toolCallingModel';
import {
  conversationToolDeclarations,
  type ConversationToolCopyKey,
} from '../conversationToolDeclarations';
import {
  offerConversationTools,
  type ConversationToolRequest,
} from '../conversationToolOffer';
import { conversationToolPreconditions } from '../conversationToolPreconditions';
import { describeConversationToolRequest } from '../conversationToolRequest';
import {
  textConversationOffers,
  voiceCallOffers,
} from '../../aiFeatures/integration/testSupport/conversationToolOfferProbe';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { voiceCallToolRequest } from '../../voiceConversation/liveConversationToolPolicy';

const declared = Object.entries(conversationToolDeclarations) as [
  ConversationToolCopyKey,
  (typeof conversationToolDeclarations)[ConversationToolCopyKey],
][];
const keyOf = new Map<string, string>(
  declared.map(([key, tool]) => [tool.id, key]),
);
const reads =
  'health records memory documents summaries conversations research recordSource memorySource recordingTranscript';
// A shortcut names no recording, and a picked one is read by its own route.
const unnamed = reads.replace(' recordingTranscript', '');
const saves =
  'ordinaryMemory statedMemory priorStatement currentStatement answer dailyReport possibilities healthSummary visitQuestions';
const composer = `${reads} ordinaryMemory statedMemory currentStatement`;

// What each prepared synthetic request has something to act on, as copy keys
// in declaration order. Every other tool stays listed and answers with its
// declared result (`sharedToolList.test.ts`). A call registers every save
// before any request.
// prettier-ignore
const mainOffers: Record<string, string> = {
  'composer plain': composer,
  'composer with search consent': `${reads} web literature ordinaryMemory statedMemory currentStatement`,
  'composer literature only': `${unnamed} literature ordinaryMemory statedMemory currentStatement`,
  // An earlier statement no longer hides the history save on one model only.
  'composer prior statement': `${reads} ordinaryMemory statedMemory priorStatement currentStatement`,
  'composer answer to save': `${composer} answer`,
  'composer daily report on screen': `${composer} dailyReport`,
  'composer health summary on screen': `${composer} healthSummary`,
  'composer possibility report on screen': `${composer} possibilities`,
  'composer visit questions on screen': `${composer} visitQuestions`,
  // Its save owner is another model than the selected one.
  'composer remote model': `${reads} statedMemory`,
  'composer photo': reads,
  'composer selected recording': `${unnamed} statedMemory`,
  'composer current statement cue': `${reads} currentStatement`,
  'shortcut plain': `${unnamed} statedMemory`,
  // A spoken request is offered the saves a typed one is.
  'app-finalized voice utterance': `${unnamed} ordinaryMemory statedMemory priorStatement currentStatement answer dailyReport`,
  'voice v3 call': `${reads} ${saves}`,
  'voice v4 call': `${reads} ${saves}`,
  'voice v5 call without search consent': `${reads} ${saves}`,
  'voice v5 call with web search consent': `${reads} web ${saves}`,
  'voice v5 call with both search consents': `${reads} web literature ${saves}`,
  'voice call bound reads': reads,
  'voice call bound reads with a composer-like observer': reads,
};

const order = declared.map(([key]) => key as string);
const asKeys = (ids: readonly string[]) =>
  ids
    .map(id => keyOf.get(id) ?? `undeclared:${id}`)
    .sort((a, b) => order.indexOf(a) - order.indexOf(b))
    .join(' ');

test('text and voice requests can act on the reviewed tools', async () => {
  const offers = { ...(await textConversationOffers()), ...voiceCallOffers() };
  expect(Object.keys(offers).sort()).toEqual(Object.keys(mainOffers).sort());
  for (const [request, ids] of Object.entries(offers)) {
    expect([request, asKeys(ids)]).toEqual([request, mainOffers[request]]);
    // No route offers a tool twice or a tool the declarations lack.
    expect(new Set(ids).size).toBe(ids.length);
  }
});

test('every declared tool states its preconditions as request facts', () => {
  const facts = Object.keys(conversationToolPreconditions);
  for (const [, tool] of declared) {
    expect(new Set(tool.requires).size).toBe(tool.requires.length);
    for (const fact of tool.requires) expect(facts).toContain(fact);
  }
  // Only two reasons exist (#3937 principle 2).
  expect(new Set(Object.values(conversationToolPreconditions))).toEqual(
    new Set(['model-cannot-call-tool', 'consent-absent']),
  );
});

const everything: ConversationToolRequest = {
  feature: 'conversation',
  model: { toolCalling: true },
  searchConsent: declared.map(([, tool]) => tool.id),
};

test('a request with every fact is offered the whole pool', () => {
  const offer = offerConversationTools(everything);
  expect(offer.offered).toEqual(declared.map(([, tool]) => tool.id));
  expect(offer.excluded).toEqual([]);
});

test('each tool left out gets exactly one declared reason', () => {
  const nothing: ConversationToolRequest = {
    feature: 'conversation',
    model: { toolCalling: false },
    searchConsent: [],
  };
  const offer = offerConversationTools(nothing);
  expect(
    [...offer.offered, ...offer.excluded.map(item => item.id)].sort(),
  ).toEqual(declared.map(([, tool]) => tool.id).sort());
  for (const item of offer.excluded) {
    const tool = declared.find(([, value]) => value.id === item.id)![1];
    // The reported precondition is the first declared one, with its reason.
    expect(item.precondition).toBe(tool.requires[0]);
    expect(item.reason).toBe(conversationToolPreconditions[item.precondition]);
  }
  expect(offer.offered).toEqual([]);
});

test('the feature never changes the result; only request facts do', () => {
  const voice = offerConversationTools({
    ...everything,
    feature: 'voice-call',
  });
  expect(voice.offered).toEqual(offerConversationTools(everything).offered);
  // A voice call registers before any request, so every read and save is
  // offered. Without consent the searches are left out for consent alone.
  const call = offerConversationTools(voiceCallToolRequest());
  expect(call.excluded.map(item => item.reason)).toEqual([
    'consent-absent',
    'consent-absent',
  ]);
  // Search consent is read per recipient and never widened.
  expect(call.offers('public-web-search')).toBe(false);
  const web = offerConversationTools(
    voiceCallToolRequest(['public-web-search']),
  );
  expect(web.offers('public-web-search')).toBe(true);
  expect(web.offers('europe-pmc-publication-search')).toBe(false);
  expect(
    web.excluded.find(item => item.id === 'europe-pmc-publication-search'),
  ).toMatchObject({ precondition: 'search-consent', reason: 'consent-absent' });
});

test('describes a request only from its model and search consent', () => {
  const describe = (observer?: object) =>
    describeConversationToolRequest({
      observer,
      selected: toolCallingModel,
      searchConsent: ['public-web-search'],
    });
  expect(describe({ inputOrigin: 'shortcut', photoInput: {} })).toEqual({
    feature: 'conversation',
    model: { toolCalling: true },
    searchConsent: ['public-web-search'],
  });
  expect(describe({ inputOrigin: 'composer' })).toEqual(describe());
  expect(describeConversationToolRequest({})).toEqual({
    feature: 'conversation',
    model: { toolCalling: false },
    searchConsent: [],
  });
});

test('a route cannot add a tool the declarations lack', () => {
  const data = localData([]).data;
  const registry = new LocalEvidenceReferenceRegistry();
  const routeOnly = {
    id: 'route-only-search',
    description: 'Synthetic route-specific tool.',
    sourceKind: 'external_medical',
    execution: 'external_read_only',
    inputSchema: { type: 'object' },
    parseInput: () => ({}),
    search: async () => ({ status: 'consent_required' }),
  } as never;
  const tools = createConversationToolBundle({
    selected: toolCallingModel,
    data,
    registry,
    observer: { inputOrigin: 'composer' },
    researchInputs: createResearchInputTracker(registry, data, 'synthetic'),
    externalTools: [routeOnly],
    publicSearchSucceeded: true,
  }).tools.map(tool => tool.id);
  expect(tools).not.toContain('route-only-search');
  expect(tools.length).toBeGreaterThan(0);
  for (const id of tools) expect(keyOf.has(id)).toBe(true);
  const offer = offerConversationTools(voiceCallToolRequest());
  expect(offer.select([{ id: 'route-only-search' }])).toEqual([]);
});
