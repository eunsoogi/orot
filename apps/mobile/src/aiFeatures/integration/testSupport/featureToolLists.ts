import { idsOfSharedTools } from '../../../conversationTools/testSupport/sharedDescriptions';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { createVisitQuestionEvidenceAliases } from '../../../agent/visitQuestions/evidenceAliases';
import { createVisitQuestionEvidenceSearchTools } from '../../../agent/visitQuestions/evidenceTools';
import { visitToolOptions } from '../../../agent/visitQuestions/visitToolOffer';
import { createVisitHealthContext } from '../../../agent/visitQuestions/healthContext';
import { createConversationMediaToolSource } from '../conversationMediaToolSource';
import { offerDailyReportTools } from '../dailyReportToolOffer';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createHealthPatternToolSource } from '../healthPatternSharedTools';
import { selectedSourceTools } from '../selectedSourceTools';
import { prepareTextOffer } from './conversationPreparedOffer';
import {
  composer,
  noIO,
  onDevice,
  remote,
  textData,
} from './conversationToolOfferRequests';
import { liveRequests, voiceOfferSnapshot } from './conversationToolOfferProbe';
import { publicEvidenceFixture } from './publicWebEvidenceTestSupport';
import { passiveVisitGeneratedTools } from '../../../agent/visitQuestions/testSupport/passiveVisitGeneratedFixture';
import { prepareRecordingReviewTools } from '../../../conversationTools/recordingReviewTools';
import type { DeclaredResultTool } from '../../../conversationTools/declaredToolResults';
import { scope } from '../../../conversationTools/testSupport/recordingReviewFixtures';

const signal = new AbortController().signal;
/** What a feature's tool list is built for: only what differs per case. */
interface ListedFor {
  readonly toolCalling?: boolean;
  /** The selected model runs in the cloud instead of on the device. */
  readonly remote?: boolean;
}

/** Everything a model step lists: what it binds and what only answers. */
const listed = (step: {
  readonly tools: readonly { readonly id: string }[];
  readonly declaredResultTools?: readonly DeclaredResultTool[];
}) => idsOfSharedTools([...step.tools, ...(step.declaredResultTools ?? [])]);

const recording = (
  feature: 'recording-candidates' | 'recording-recap',
  toolCalling: boolean,
) =>
  listed(
    prepareRecordingReviewTools({
      feature,
      toolCalling,
      data: textData(),
      recording: {
        sourceId: scope.sourceIds[0]!,
        current: () => true,
        isCurrent: async () => true,
      },
    }),
  );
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

/** A question with one attachment. Its own content is all it may read. */
const attached =
  (attachment: object) =>
  async (request: ListedFor = {}) =>
    listed(
      await selectedSourceTools({
        question: 'Synthetic question',
        attachment: { isCurrent: () => true, ...attachment } as never,
        selected: model(request),
        data: textData(),
        registry: new LocalEvidenceReferenceRegistry(),
        protectedCurrent: async () => true,
        signal,
      }),
    );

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
    idsOfSharedTools(
      offerDailyReportTools({
        toolCalling,
        extendedReadConsent: !cloud,
      }).definitions,
    ),
  'Visit Questions': async ({ toolCalling = true } = {}) =>
    listed(
      visitToolOptions(
        model({ toolCalling }).provider,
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
        }),
      ),
    ),
  // The report is one entry of the Conversation service.
  'Disease Possibility': (request = {}) =>
    textToolList(request, {}, { entryIntent: 'possibilities' }),
  'Health Pattern Finder': async (request = {}) =>
    listed(
      await createHealthPatternToolSource(async () => textData())({
        selected: model(request) as never,
        registry: new LocalEvidenceReferenceRegistry(),
      }),
    ),
  'recording candidates': async ({ toolCalling = true } = {}) =>
    recording('recording-candidates', toolCalling),
  'recording recap': async ({ toolCalling = true } = {}) =>
    recording('recording-recap', toolCalling),
  'photo turn': async (request = {}) => {
    const step = await createConversationMediaToolSource({
      loadLocalData: async () => textData(),
      registry: new LocalEvidenceReferenceRegistry(),
      consent: publicEvidenceFixture().consent,
    })({
      selected: model(request) as never,
      signal,
      toolTurns: true,
    });
    return step ? listed(step) : [];
  },
  'attached file question': attached({ sections: [] }),
  'attached recording question': attached({ sourceId: scope.sourceIds[0]! }),
  'attached saved material question': attached({ read: noIO }),
  'attached health records question': attached({ records: [] }),
};
