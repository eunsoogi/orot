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
import { prepare as prepareRecording } from '../testSupport/recordingReviewFixtures';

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

const daily = (remoteProcessing: boolean) =>
  offerDailyReportTools({
    toolCalling: true,
    onDevice: !remoteProcessing,
    remoteProcessing,
  }).definitions.map(tool => tool.name);

const lists: Record<string, () => Promise<readonly string[]>> = {
  'typed Conversation': async () =>
    (await prepareTextOffer(textRequests['composer plain']!)).ids,
  'Conversation shortcut': async () =>
    (await prepareTextOffer(textRequests['shortcut plain']!)).ids,
  'voice call': async () =>
    voiceOfferSnapshot(liveRequests['voice v5 call without search consent'])
      .registered,
  'Daily Summary on the device': async () => daily(false),
  'Daily Summary with a remote model': async () => daily(true),
  'Visit Questions': async () =>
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
      toolCalling: true,
      healthContextTool: createVisitHealthContext(noIO, new Map()).tool,
      generatedTools: passiveVisitGeneratedTools(),
    }).map(tool => tool.id),
  'Disease Possibility': async () => {
    const data = textData();
    const registry = new LocalEvidenceReferenceRegistry();
    const { consent } = publicEvidenceFixture();
    return (
      await prepareDiseaseSharedTools({
        feature: 'disease-possibility',
        selected: onDevice as never,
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
  'Health Pattern Finder': async () =>
    (
      await createHealthPatternToolSource(async () => textData())({
        selected: onDevice,
        registry: new LocalEvidenceReferenceRegistry(),
      })
    ).tools.map(tool => tool.id),
  'recording candidates': async () =>
    prepareRecording(textData()).tools.map(tool => tool.id),
  'recording recap': async () =>
    prepareRecording(textData(), 'recording-recap').tools.map(tool => tool.id),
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
