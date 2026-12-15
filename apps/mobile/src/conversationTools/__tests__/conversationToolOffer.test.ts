import { createConversationToolBundle } from '../conversationToolBundle';
import {
  conversationToolDeclarations,
  type ConversationToolCopyKey,
} from '../conversationToolDeclarations';
import {
  offerConversationTools,
  type ConversationToolRequest,
} from '../conversationToolOffer';
import {
  conversationRequestContents,
  conversationToolPreconditions,
} from '../conversationToolPreconditions';
import { describeConversationToolRequest } from '../conversationToolRequest';
import {
  textConversationOffers,
  voiceCallOffers,
} from '../../aiFeatures/integration/testSupport/conversationToolOfferProbe';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { localData } from '../../aiFeatures/integration/featureServiceFixtures';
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
  'health records memory documents summaries conversations research recordSource memorySource';
const composer = `${reads} ordinaryMemory statedMemory currentStatement`;

// What `main` 1d5199a30 offered for the same synthetic requests, as copy keys
// in declaration order. #3938 moves where the decision is made, not the
// result: a change here changes what a text or voice request is offered.
// prettier-ignore
const mainOffers: Record<string, string> = {
  'composer plain': composer,
  'composer with search consent': `${reads} web literature ordinaryMemory statedMemory currentStatement`,
  'composer literature only': `${reads} literature ordinaryMemory statedMemory currentStatement`,
  'composer recording request': `${reads} recordingTranscript ordinaryMemory statedMemory currentStatement`,
  'shortcut recording request': `${reads} statedMemory`,
  'composer prior statement': `${reads} ordinaryMemory priorStatement currentStatement`,
  'composer answer to save': `${composer} answer`,
  'composer daily report on screen': `${composer} dailyReport`,
  'composer health summary on screen': `${composer} healthSummary`,
  'composer possibility report on screen': `${composer} possibilities`,
  'composer visit questions on screen': `${composer} visitQuestions`,
  'composer remote model': `${reads} statedMemory`,
  'composer photo': `${reads} ordinaryMemory statedMemory`,
  'composer selected recording': `${reads} statedMemory`,
  'composer current statement cue': `${reads} currentStatement`,
  'shortcut plain': `${reads} statedMemory`,
  'app-finalized voice utterance': `${reads} statedMemory currentStatement answer dailyReport`,
  'voice v3 call': 'health',
  'voice v4 call': reads,
  'voice v5 call without search consent': reads,
  'voice v5 call with web search consent': `${reads} web`,
  'voice v5 call with both search consents': `${reads} web literature`,
  'voice call bound reads': reads,
  'voice call bound reads with a composer-like observer': reads,
};

const order = declared.map(([key]) => key as string);
const asKeys = (ids: readonly string[]) =>
  ids
    .map(id => keyOf.get(id) ?? `undeclared:${id}`)
    .sort((a, b) => order.indexOf(a) - order.indexOf(b))
    .join(' ');

test('text and voice requests are offered the same tools as on main', () => {
  const offers = { ...textConversationOffers(), ...voiceCallOffers() };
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
  // Only three reasons exist (#3937 principle 2).
  expect(new Set(Object.values(conversationToolPreconditions))).toEqual(
    new Set([
      'model-cannot-call-tool',
      'consent-absent',
      'request-lacks-target',
    ]),
  );
});

const everything: ConversationToolRequest = {
  feature: 'conversation',
  model: { toolCalling: true, onDevice: true },
  searchConsent: declared.map(([, tool]) => tool.id),
  contains: conversationRequestContents,
};

test('a request with every fact is offered the whole pool', () => {
  const offer = offerConversationTools(everything);
  expect(offer.offered).toEqual(declared.map(([, tool]) => tool.id));
  expect(offer.excluded).toEqual([]);
});

test('each tool left out gets exactly one declared reason', () => {
  const nothing: ConversationToolRequest = {
    feature: 'conversation',
    model: { toolCalling: false, onDevice: false },
    searchConsent: [],
    contains: [],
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
  // Reads with no precondition are never left out.
  expect(offer.offered).toEqual(
    declared.filter(([, tool]) => !tool.requires.length).map(([, t]) => t.id),
  );
});

test('the feature never changes the result; only request facts do', () => {
  const voice = offerConversationTools({
    ...everything,
    feature: 'voice-call',
  });
  expect(voice.offered).toEqual(offerConversationTools(everything).offered);
  // A voice call registers before any request, so it lacks every target fact.
  const call = offerConversationTools(voiceCallToolRequest());
  const lacking = call.excluded.filter(
    item => item.reason === 'request-lacks-target',
  );
  // Without consent the searches are left out for consent, nothing else.
  expect(
    call.excluded
      .filter(item => !lacking.includes(item))
      .map(item => item.reason),
  ).toEqual(['consent-absent', 'consent-absent']);
  expect(lacking.map(item => keyOf.get(item.id))).toEqual([
    'recordingTranscript',
    'heartRate',
    'ordinaryMemory',
    'statedMemory',
    'priorStatement',
    'currentStatement',
    'answer',
    'dailyReport',
    'possibilities',
    'healthSummary',
    'visitQuestions',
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

test('describes a text request only from what it carries', () => {
  const request = describeConversationToolRequest({
    observer: { inputOrigin: 'shortcut' },
  });
  expect(request.contains).toEqual(['finalized-user-request']);
  expect(request.model).toEqual({ toolCalling: false, onDevice: false });
  expect(request.searchConsent).toEqual([]);
});

test('a route cannot add a tool the declarations lack or the request misses', () => {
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
    data,
    registry,
    observer: { inputOrigin: 'composer' },
    researchInputs: createResearchInputTracker(registry, data, 'synthetic'),
    externalTools: [routeOnly],
    publicSearchSucceeded: true,
  }).tools.map(tool => tool.id);
  expect(tools).not.toContain('route-only-search');
  for (const id of tools) expect(keyOf.has(id)).toBe(true);
  const offer = offerConversationTools(voiceCallToolRequest());
  expect(
    offer.select([
      { id: 'route-only-search' },
      { id: 'remember-daily-report' },
    ]),
  ).toEqual([]);
});
