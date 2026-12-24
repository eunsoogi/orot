import type { ReactNode } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { DisplayMessage } from './ConversationMessage';
import type { ResolveConversationToolSource } from './ConversationToolEventSources';
import type { ConversationActivitySnapshot } from './conversationActivity';
import type { ConversationSession } from './conversationSessionTypes';
import type { ReplyFocusHandle } from '../replyNotifications/replyFocus';

export type VoiceMarkerPresentation = NonNullable<
  ConversationSession['taskCards']
>[number] & {
  readonly observedQuote?: import('./ConversationObservedVoiceQuote').ReadObservedVoiceQuote;
};

/** Inputs shared by the transcript, activity indicator, and retained reply focus. */
export interface ConversationHistoryProps {
  readonly onContinueCold?: (requestId: string) => void;
  readonly coldResumeBusy?: boolean;
  readonly steeringInstructions?: readonly import('../storage/conversationSteeringStorage').StoredSteeringInstruction[];
  readonly restoring?: boolean;
  readonly restoringHistory?: boolean;
  /** Pause protected position activity under this History scene's own source. */
  readonly readingPositionSuspended?: boolean;
  /** Resolve ownership when native events arrive; a captured render can be stale. */
  readonly ownsViewport?: () => boolean;
  readonly messages: readonly DisplayMessage[];
  readonly savedHistoryDisplay?: ConversationSession['savedHistoryDisplay'];
  readonly joinedHistory?: ConversationSession['joinedHistory'];
  readonly voiceEndCards?: readonly VoiceMarkerPresentation[];
  readonly pendingMessage: ConversationSession['pendingMessage'];
  readonly error: string;
  readonly onOpenSource: (
    reference: EvidenceReference,
    owner?: import('../aiFeatures/integration/coldConversationSourceResolvers').ColdConversationSourceOwner,
  ) => void;
  readonly onLinkError: () => void;
  readonly bottomInset?: number;
  readonly header?: ReactNode;
  readonly beforeMessages?: ReactNode;
  readonly footer?: ReactNode;
  /** The stored cards that the footer draws. */
  readonly footerCardIds?: readonly string[];
  readonly entryChoices?: ReactNode;
  readonly entryChoicesMayEnd?: boolean;
  readonly compact?: boolean;
  readonly latestPlacement?: 'initial-only';
  readonly unsavedCount?: number;
  readonly retryingSave?: boolean;
  readonly onRetrySave?: () => void;
  readonly restoreFailed?: boolean;
  readonly onRetryRestore?: () => void;
  readonly historyHasMore?: boolean;
  readonly historyLoading?: boolean;
  readonly historyLoadFailed?: boolean;
  readonly onLoadOlderHistory?: (signal?: AbortSignal) => Promise<void>;
  readonly sessionId?: number;
  readonly toolSourceSessionId?: string | null;
  readonly resolveColdToolSource?: import('../aiFeatures/integration/coldConversationSourceResolvers').ResolveColdConversationToolSource;
  readonly resolveToolSource?: ResolveConversationToolSource;
  readonly renderVisitQuestions?: (message: DisplayMessage) => ReactNode;
  readonly replyFocus?: ReplyFocusHandle;
  readonly requestSessionId?: number;
  readonly requestActivity?: ConversationActivitySnapshot | null;
}
