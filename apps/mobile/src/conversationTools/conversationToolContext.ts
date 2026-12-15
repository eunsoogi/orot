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
  readonly overviewVisitSelection?:
    | import('../routes/overview/overviewVisitSelection').OverviewVisitSelection
    | null;
  readonly possibilityReceipt?: OverviewPossibilityReceipt;
  readonly preparedVisitReceipt?: PreparedVisitReceipt;
  readonly overviewSummaryReceipt?: import('./overviewSummaryReceipt').OverviewSummaryReceipt;
  readonly protectedLocalInput?: true;
  readonly conversationScope?: string;
  readonly retentionSession?: ResearchSessionLease;
  readonly recordingClarification?: unknown;
  readonly photoInput?: unknown;
  readonly expectedVoiceSelection?: unknown;
  readonly expectedConversationModel?: {
    readonly isCurrent?: () => boolean;
    readonly isDurablyCurrent?: () => Promise<boolean>;
  };
};

/** The text turn that owns composer-only tool views. Its signal and run ID
 * retire every view read and proof prepared for that turn. */
export type ConversationToolPreparationOwner = Readonly<{
  operationRunId: string;
  signal: AbortSignal;
}>;
