import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import type { ConversationToolContext } from './conversationToolContext';
import type { ConversationToolRequest } from './conversationToolOffer';
import type { ConversationRequestContent } from './conversationToolPreconditions';

/** The request fields both the text and the voice utterance observers carry;
 * structural so neither route's observer type is imported here. */
type RequestObserver = ConversationToolContext & {
  readonly selectedRecordingTranscript?: unknown;
  readonly reportBookmark?: { readonly kind?: string };
  readonly possibilityBookmark?: unknown;
  readonly visitQuestionsBookmark?: unknown;
  readonly archivedAnswerMemoryTarget?: unknown;
  readonly retainedHistory?: readonly unknown[];
};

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
 * reads what the request already carries; every fact here is one the tool's
 * own builder also requires, so the builder never offers less than before.
 * Owners, leases and consent are still proven by each tool when it runs.
 */
export function describeConversationToolRequest(input: {
  readonly observer?: RequestObserver;
  readonly selected?: SelectedModel;
  readonly history?: {
    readonly protectedAuthoredSources?: readonly unknown[];
  };
  /** The request asks only for medical literature. */
  readonly literatureOnly?: boolean;
  readonly searchConsent?: readonly string[];
}): ConversationToolRequest {
  const { observer, selected, history } = input;
  const own =
    observer?.inputOrigin === 'composer' &&
    !observer.selectedRecordingTranscript;
  const composer = observer?.inputOrigin === 'composer';
  const report = observer?.reportBookmark;
  const facts: Record<ConversationRequestContent, unknown> = {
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
    'prior-user-statement': history?.protectedAuthoredSources?.length,
    'answer-to-save':
      observer?.archivedAnswerMemoryTarget ?? observer?.retainedHistory?.at(-1),
    'daily-report-to-bookmark': report?.kind === 'daily-report',
    'health-summary-to-bookmark': report && report.kind !== 'daily-report',
    // A report on screen takes precedence over a possibility candidate.
    'possibility-report-to-bookmark': !report && observer?.possibilityBookmark,
    'visit-questions-to-bookmark': observer?.visitQuestionsBookmark,
  };
  return {
    feature: 'conversation',
    model: {
      toolCalling: selected?.provider.capabilities.toolCalling === true,
      onDevice:
        selected?.provider.id === APPLE_PROVIDER_ID &&
        !selected.remoteProcessing,
    },
    searchConsent: input.searchConsent ?? [],
    contains: (Object.keys(facts) as ConversationRequestContent[]).filter(
      fact => Boolean(facts[fact]),
    ),
  };
}
