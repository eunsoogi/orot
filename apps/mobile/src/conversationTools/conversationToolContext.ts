import type { OverviewPossibilityReceipt } from './overviewPossibilityToolSource';
import type { MultiAgentInvocation } from '@orot/agent-runtime';
import type { PreparedVisitReceipt } from '../aiFeatures/integration/prepareOwnedVisitQuestionFact';
import type { ResearchSessionLease } from '../storage/researchArtifactStorage';

/** Capabilities and negative fences supplied by the owning request adapter.
 * The catalog never imports a channel's UI observer or uses model text as an
 * identity or to supply any of these fields. */
export type ConversationToolContext = Pick<
  MultiAgentInvocation,
  'onApprovalWait'
> & {
  readonly inputOrigin?: 'composer' | 'shortcut';
  /** The request is the app's finished transcript of what the user said. */
  readonly spokenRequest?: true;
  readonly overviewVisitSelection?:
    | import('../routes/overview/overviewVisitSelection').OverviewVisitSelection
    | null;
  readonly possibilityReceipt?: OverviewPossibilityReceipt;
  readonly preparedVisitReceipt?: PreparedVisitReceipt;
  readonly protectedLocalInput?: true;
  /** The user typed a request to remember something. It goes to the selected
   * model like any other message, but starts no search. */
  readonly memoryCommand?: true;
  readonly conversationScope?: string;
  readonly retentionSession?: ResearchSessionLease;
  readonly photoInput?: unknown;
  readonly selectedRecordingTranscript?: unknown;
  readonly expectedVoiceSelection?: unknown;
  readonly expectedConversationModel?: {
    readonly isCurrent?: () => boolean;
    readonly isDurablyCurrent?: () => Promise<boolean>;
  };
};

/** The request is the user's own words, typed or spoken, not a canned prompt. */
export const isUsersOwnRequest = (
  observer?: Pick<ConversationToolContext, 'inputOrigin' | 'spokenRequest'>,
) => observer?.inputOrigin === 'composer' || observer?.spokenRequest === true;

/** The text turn that owns composer-only tool views. Its signal and run ID
 * retire every view read and proof prepared for that turn. */
export type ConversationToolPreparationOwner = Readonly<{
  operationRunId: string;
  signal: AbortSignal;
}>;
