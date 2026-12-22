import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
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
  composer,
  noIO,
  onDevice,
  remote,
  textData,
} from '../../aiFeatures/integration/testSupport/conversationToolOfferRequests';
import {
  liveRequests,
  voiceOfferSnapshot,
} from '../../aiFeatures/integration/testSupport/conversationToolOfferProbe';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { passiveVisitGeneratedTools } from '../../agent/visitQuestions/testSupport/passiveVisitGeneratedFixture';
import { prepareRecordingReviewTools } from '../recordingReviewTools';
import { scope } from './recordingReviewFixtures';

const signal = new AbortController().signal;
/** What a feature's tool list is built for: only what differs per case. */
interface ListedFor {
  readonly toolCalling?: boolean;
  /** The selected model runs in the cloud instead of on the device. */
  readonly remote?: boolean;
}

const recording = (
  feature: 'recording-candidates' | 'recording-recap',
  toolCalling: boolean,
) =>
  prepareRecordingReviewTools({
    feature,
    toolCalling,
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
const model = ({ toolCalling = true, remote: cloud = false }: ListedFor) => {
  const target = cloud ? remote() : onDevice;
  return {
    ...target,
    provider: {
      ...target.provider,
      capabilities: { ...target.provider.capabilities, toolCalling },
    },
  };
};

/** A text request whose owners are the selected model's own, with what the
 * Conversation service passes for an ordinary request. */
export const textToolList = async (
  { toolCalling = true, remote: cloud = false }: ListedFor,
  content: Partial<RagConversationObserver> = {},
  request: Partial<Parameters<typeof prepareTextOffer>[0]> = {},
) => {
  const { selection } = cloud ? remote() : onDevice;
  const current = () => true;
  const owner = { ...selection, current, recheck: async () => true };
  const offer = await prepareTextOffer({
    ...request,
    observer: composer({
      ...content,
      expectedConversationModel: { ...selection, isCurrent: current },
      templateProposalOwner: { ...owner, watch: () => () => {} },
    } as never),
    remote: cloud,
    remoteMemory: true,
    withoutToolCalling: !toolCalling,
  });
  return offer.ids;
};

/** The real tool list of every AI feature, built from synthetic data and with
 * no search consent. Nothing here runs a tool or calls a model. */
export const featureToolLists: Record<
  string,
  (request?: ListedFor) => Promise<readonly string[]>
> = {
  'typed Conversation': (request = {}) => textToolList(request),
  'Conversation shortcut': (request = {}) =>
    textToolList(request, { inputOrigin: 'shortcut' }),
  // A call's realtime model always calls tools. Its consent version decides
  // what a read may return to that model, never which tools are registered.
  'voice call with v3 consent': async () =>
    voice(liveRequests['voice v3 call']),
  'voice call with v4 consent': async () =>
    voice(liveRequests['voice v4 call']),
  'voice call with v5 consent': async () =>
    voice(liveRequests['voice v5 call without search consent']),
  'Daily Summary': async ({ toolCalling = true, remote: cloud = false } = {}) =>
    offerDailyReportTools({
      toolCalling,
      remoteProcessing: cloud,
    }).definitions.map(tool => tool.name),
  'Visit Questions': async ({ toolCalling = true } = {}) =>
    createVisitQuestionEvidenceSearchTools({
      aliases: createVisitQuestionEvidenceAliases({
        items: [],
        coverage: [],
        conflicts: [],
      }),
      searchEvidence: noIO,
      initialEvidenceCount: 0,
      maxEvidenceItems: 8,
      toolCalling,
      healthContextTool: createVisitHealthContext(noIO, new Map()).tool,
      generatedTools: passiveVisitGeneratedTools(),
    }).map(tool => tool.id),
  'Disease Possibility': async (request = {}) => {
    const data = textData();
    const registry = new LocalEvidenceReferenceRegistry();
    const { consent } = publicEvidenceFixture();
    return (
      await prepareDiseaseSharedTools({
        feature: 'disease-possibility',
        selected: model(request) as never,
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
  'Health Pattern Finder': async (request = {}) =>
    (
      await createHealthPatternToolSource(async () => textData())({
        selected: model(request) as never,
        registry: new LocalEvidenceReferenceRegistry(),
      })
    ).tools.map(tool => tool.id),
  'recording candidates': async ({ toolCalling = true } = {}) =>
    recording('recording-candidates', toolCalling),
  'recording recap': async ({ toolCalling = true } = {}) =>
    recording('recording-recap', toolCalling),
  'photo or file turn': async (request = {}) =>
    (await createConversationMediaToolSource({
      loadLocalData: async () => textData(),
      registry: new LocalEvidenceReferenceRegistry(),
      consent: publicEvidenceFixture().consent,
    })({
      selected: model(request) as never,
      signal,
      toolTurns: true,
    }))!.tools.map(tool => tool.id),
};
