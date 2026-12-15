import { isOnDeviceAppDataSelection } from '../agent/execution/appDataModelAllowlist';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { ConversationToolContext } from './conversationToolContext';
import type { ConversationToolRequest } from './conversationToolOffer';
import {
  conversationRequestContents,
  type ConversationRequestContent,
} from './conversationToolPreconditions';

/** The request fields both the text and the voice utterance observers carry;
 * structural so neither route's observer type is imported here. */
type RequestObserver = ConversationToolContext & {
  readonly selectedRecordingTranscript?: unknown;
};

/** Registration describes the full catalog. A bound turn supplies its actual
 * readers, without looking at protected data or reading any records. */
export function conversationReadTargets(data?: AiFeatureLocalData) {
  const summary = !data || Boolean(data.summaryArtifactDiscovery);
  const conversation = !data || Boolean(data.conversationArtifactDiscovery);
  const research = !data || Boolean(data.researchArtifactDiscovery);
  const sources = {
    'health-context-source': !data || Boolean(data.readHealthContext),
    'summary-catalog': summary,
    'conversation-catalog': conversation,
    'research-catalog': research,
    'artifact-catalog': summary || conversation || research,
  } satisfies Partial<Record<ConversationRequestContent, boolean>>;
  return (Object.keys(sources) as (keyof typeof sources)[]).filter(
    source => sources[source],
  );
}

type ReadTargets = ReturnType<typeof conversationReadTargets>;

/** Facts about what a request can save. Only the save lanes of a finalized
 * text request can tell them (`conversationSaveTargets`), because each is a
 * save's own target check; a request described without them has none. */
export type ConversationSaveTargetFact = Exclude<
  ConversationRequestContent,
  | ReadTargets[number]
  | 'finalized-user-request'
  | 'user-authored-request'
  | 'recording-in-request'
  | 'heart-rate-confirmation'
>;

type SelectedModel = {
  readonly provider: {
    readonly id: string;
    readonly capabilities: { readonly toolCalling?: boolean };
  };
  readonly remoteProcessing: boolean;
};

/**
 * Describes a finalized Conversation request (typed, a shortcut, or a voice
 * utterance the app finalized) as facts for `offerConversationTools`. It only
 * reads what the request already carries and the save targets its save
 * lanes found; every fact is one the tool's own builder also checks, so the
 * offer equals what the builders can build.
 * Owners, leases and consent are still proven by each tool when it runs.
 */
export function describeConversationToolRequest(input: {
  readonly observer?: RequestObserver;
  readonly selected?: SelectedModel;
  readonly readTargets?: ReadTargets;
  readonly saveTargets?: Partial<Record<ConversationSaveTargetFact, unknown>>;
  /** The request asks only for medical literature. */
  readonly literatureOnly?: boolean;
  readonly searchConsent?: readonly string[];
}): ConversationToolRequest {
  const { observer, selected } = input;
  const own =
    observer?.inputOrigin === 'composer' &&
    !observer.selectedRecordingTranscript;
  const composer = observer?.inputOrigin === 'composer';
  const facts: Partial<Record<ConversationRequestContent, unknown>> = {
    ...input.saveTargets,
    'finalized-user-request': true,
    'user-authored-request': own,
    'recording-in-request':
      !input.literatureOnly && composer && observer.recordingClarification,
    'heart-rate-confirmation':
      !input.literatureOnly &&
      composer &&
      !observer.expectedVoiceSelection &&
      !observer.photoInput &&
      observer.confirmTypedHeartRate,
  };
  return {
    feature: 'conversation',
    model: {
      toolCalling: selected?.provider.capabilities.toolCalling === true,
      onDevice: selected !== undefined && isOnDeviceAppDataSelection(selected),
    },
    searchConsent: input.searchConsent ?? [],
    contains: [
      ...(input.readTargets ?? []),
      ...conversationRequestContents.filter(fact => Boolean(facts[fact])),
    ],
  };
}
