import { createVisitQuestionEvidenceAliases } from '../../agent/visitQuestions/evidenceAliases';
import { createVisitQuestionEvidenceSearchTools } from '../../agent/visitQuestions/evidenceTools';
import { createVisitHealthContext } from '../../agent/visitQuestions/healthContext';
import { createConversationMediaToolSource } from '../../aiFeatures/integration/conversationMediaToolSource';
import { offerDailyReportTools } from '../../aiFeatures/integration/dailyReportToolOffer';
import { prepareDiseaseSharedTools } from '../../aiFeatures/integration/diseaseSharedTools';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createHealthPatternToolSource } from '../../aiFeatures/integration/healthPatternSharedTools';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { prepareTextOffer } from '../../aiFeatures/integration/testSupport/conversationPreparedOffer';
import {
  noIO,
  onDevice,
  textData,
  textRequests,
} from '../../aiFeatures/integration/testSupport/conversationToolOfferRequests';
import {
  liveRequests,
  voiceOfferSnapshot,
} from '../../aiFeatures/integration/testSupport/conversationToolOfferProbe';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { passiveVisitGeneratedTools } from '../../agent/visitQuestions/testSupport/passiveVisitGeneratedFixture';
import { conversationToolDeclarations } from '../conversationToolDeclarations';
import { prepareRecordingReviewTools } from '../recordingReviewTools';
import { scope } from '../testSupport/recordingReviewFixtures';

/**
 * Every AI feature builds its real tool list here from synthetic data, with a
 * model that calls tools and no search consent. A case marked `failing` still
 * differs because the request has nothing for some tool to act on. Jest fails
 * a `failing` case as soon as its list is complete, so none can stay marked.
 */
const signal = new AbortController().signal;
const declared = Object.values(conversationToolDeclarations);
const complete = declared
  .filter(
    tool => !(tool.requires as readonly string[]).includes('search-consent'),
  )
  .map(tool => tool.id as string)
  .sort();

const daily = (remoteProcessing: boolean, toolCalling: boolean) =>
  offerDailyReportTools({
    toolCalling,
    onDevice: !remoteProcessing,
    remoteProcessing,
  }).definitions.map(tool => tool.name);

const recording = (
  feature: 'recording-candidates' | 'recording-recap',
  toolCalling: boolean,
) =>
  prepareRecordingReviewTools({
    feature,
    toolCalling,
    onDevice: true,
    data: textData(),
    scope,
    recording: {
      sourceId: scope.sourceIds[0]!,
      current: () => true,
      isCurrent: async () => true,
    },
  }).tools.map(tool => tool.id);
const voice = (request: (typeof liveRequests)[keyof typeof liveRequests]) =>
  voiceOfferSnapshot(request).registered;
const model = (toolCalling: boolean) => ({
  ...onDevice,
  provider: {
    ...onDevice.provider,
    capabilities: { ...onDevice.provider.capabilities, toolCalling },
  },
});

const lists: Record<
  string,
  (toolCalling?: boolean) => Promise<readonly string[]>
> = {
  'typed Conversation': async (toolCalling = true) =>
    (
      await prepareTextOffer({
        ...textRequests['composer plain']!,
        withoutToolCalling: !toolCalling,
      })
    ).ids,
  'Conversation shortcut': async (toolCalling = true) =>
    (
      await prepareTextOffer({
        ...textRequests['shortcut plain']!,
        withoutToolCalling: !toolCalling,
      })
    ).ids,
  // A call's realtime model always calls tools. Its consent version decides
  // what a read may return to that model, never which tools are registered.
  'voice call with v3 consent': async () =>
    voice(liveRequests['voice v3 call']),
  'voice call with v4 consent': async () =>
    voice(liveRequests['voice v4 call']),
  'voice call with v5 consent': async () =>
    voice(liveRequests['voice v5 call without search consent']),
  'Daily Summary on the device': async (toolCalling = true) =>
    daily(false, toolCalling),
  'Daily Summary with a remote model': async (toolCalling = true) =>
    daily(true, toolCalling),
  'Visit Questions': async (toolCalling = true) =>
    createVisitQuestionEvidenceSearchTools({
      aliases: createVisitQuestionEvidenceAliases({
        items: [],
        coverage: [],
        conflicts: [],
      }),
      searchEvidence: noIO,
      initialEvidenceCount: 0,
      maxEvidenceItems: 8,
      onDevice: true,
      toolCalling,
      healthContextTool: createVisitHealthContext(noIO, new Map()).tool,
      generatedTools: passiveVisitGeneratedTools(),
    }).map(tool => tool.id),
  'Disease Possibility': async (toolCalling = true) => {
    const data = textData();
    const registry = new LocalEvidenceReferenceRegistry();
    const { consent } = publicEvidenceFixture();
    return (
      await prepareDiseaseSharedTools({
        feature: 'disease-possibility',
        selected: model(toolCalling) as never,
        consent,
        external: { tools: [], validates: () => false } as never,
        data,
        registry,
        researchInputs: createResearchInputTracker(registry, data),
        runId: 'synthetic-disease-run',
        signal,
      })
    ).tools.map(tool => tool.id);
  },
  'Health Pattern Finder': async (toolCalling = true) =>
    (
      await createHealthPatternToolSource(async () => textData())({
        selected: model(toolCalling) as never,
        registry: new LocalEvidenceReferenceRegistry(),
      })
    ).tools.map(tool => tool.id),
  'recording candidates': async (toolCalling = true) =>
    recording('recording-candidates', toolCalling),
  'recording recap': async (toolCalling = true) =>
    recording('recording-recap', toolCalling),
  'photo or file turn': async () =>
    (await createConversationMediaToolSource({
      loadLocalData: async () => textData(),
      registry: new LocalEvidenceReferenceRegistry(),
      consent: publicEvidenceFixture().consent,
    })({ selected: onDevice as never, signal, toolTurns: true }))!.tools.map(
      tool => tool.id,
    ),
};

test('every feature list holds only declared tools, each once, and no search', async () => {
  for (const [feature, build] of Object.entries(lists)) {
    const ids = await build();
    expect([feature, ids.length > 0]).toEqual([feature, true]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(complete).toEqual(expect.arrayContaining([...ids]));
  }
});

test.failing.each(Object.keys(lists))(
  '%s offers the complete shared list',
  async feature => {
    expect([...(await lists[feature]!())].sort()).toEqual(complete);
  },
);

test.failing(
  'only tool calling and search consent decide what is offered',
  () => {
    const facts = new Set<string>(declared.flatMap(tool => tool.requires));
    expect([...facts].sort()).toEqual(['search-consent', 'tool-calling-model']);
    for (const { id, requires } of declared)
      expect([id, requires]).toEqual([
        id,
        expect.arrayContaining(['tool-calling-model']),
      ]);
  },
);

// A route that has no guided reads for such a model already offers nothing.
const guided = [
  'typed Conversation',
  'Conversation shortcut',
  'Visit Questions',
  'Disease Possibility',
  'Health Pattern Finder',
  'recording candidates',
  'recording recap',
];
test.failing.each(guided)(
  '%s offers no tool to a model that cannot call tools',
  async feature => {
    expect(await lists[feature]!(false)).toEqual([]);
  },
);
test('Daily Summary offers no tool to a model that cannot call tools', () => {
  expect([...daily(false, false), ...daily(true, false)]).toEqual([]);
});

test('a call lists a search only with its search consent and the v5 consent to return results', () => {
  const search = declared
    .filter(({ requires }) =>
      (requires as readonly string[]).includes('search-consent'),
    )
    .map(({ id }) => id);
  const listed = (policy: string) =>
    voice({ policy, search } as never).filter(id =>
      (search as readonly string[]).includes(id),
    );
  expect(listed('common-tools-v3')).toEqual([]);
  expect(listed('common-tools-v4')).toEqual([]);
  expect(listed('common-tools-v5')).toEqual(search);
});
