import type { ReactNode } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { AiFeatureNavigationStateChange } from '../aiFeatures/integration/useAiFeatureNavigationState';
import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import type { ResolveConversationToolSource } from './ConversationToolEventSources';
import type { RagConversationMessage } from './task';
import type {
  RagConversationObserver,
  RagConversationOutcome,
} from './service';
import type { DisplayMessage } from './ConversationMessage';
import type { ConversationSessions } from './conversationSessions';

/** Public screen inputs keep the transcript, source actions, and composer on their existing owners. */
export interface ConversationScreenProps {
  readonly isEntryCurrent?: import('./reportBookmarkOwnership').ReportBookmarkVisibility;
  readonly ownsConversationPresentation?: () => boolean;
  readonly discoverManualVisits?: import('../aiFeatures/integration/featureServiceTypes').AiFeatureServices['conversationArtifacts'];
  /** A native dashboard detail shows the already-active session, not a new entry. */
  readonly reuseSessionPresentation?: boolean;
  readonly entryContext?: ConversationEntryContext;
  readonly providerSelection?: ReactNode;
  readonly voiceSelection?: {
    readonly revision: number;
    readonly resolve: () => Promise<
      import('../aiFeatures/integration/provider').SelectedAiResolution
    >;
  };
  /** Structured task content is rendered inside the conversation viewport. */
  readonly renderReportTask?: (
    onChat: (
      target: NonNullable<ConversationEntryContext['dailyReport']>,
    ) => void,
    onTaskIdentity: (
      identity: import('@orot/domain').DailyReportIdentity,
    ) => Promise<void>,
    onTaskResult: (
      target: NonNullable<ConversationEntryContext['dailyReport']>,
    ) => Promise<void>,
    expectedReport?: NonNullable<ConversationEntryContext['dailyReport']>,
    taskRevision?: number,
  ) => ReactNode;
  readonly renderSavedReport?: (
    report: NonNullable<ConversationEntryContext['dailyReport']>,
    onChat: (
      target: NonNullable<ConversationEntryContext['dailyReport']>,
    ) => void,
  ) => ReactNode;
  readonly renderStoredReportTask?: (
    card: import('./conversationTaskState').RetainedConversationTask,
    onChat: (
      target: NonNullable<ConversationEntryContext['dailyReport']>,
    ) => void,
    onTaskIdentity: (
      identity: import('@orot/domain').DailyReportIdentity,
    ) => Promise<void>,
    onTaskResult: (
      target: NonNullable<ConversationEntryContext['dailyReport']>,
    ) => Promise<void>,
    sessionId: number,
  ) => ReactNode;
  readonly navigationRouteKey?: string;
  readonly onNavigationStateChange?: AiFeatureNavigationStateChange;
  readonly onBack: () => void;
  readonly onOpenHistory?: () => void;
  /** A supplied dashboard keeps the current session and uses the stock composer. */
  readonly overviewContent?: ReactNode;
  readonly onOpenDailyReport?: () => void;
  readonly retainedActions?: import('./ConversationRetainedActions').RetainedHealthActions;
  readonly onSend: (
    question: string,
    previousMessages: readonly RagConversationMessage[],
    signal?: AbortSignal,
    observer?: RagConversationObserver,
    entryContext?: ConversationEntryContext,
  ) => Promise<RagConversationOutcome>;
  readonly onOpenSource: (
    reference: EvidenceReference,
    owner?: import('../aiFeatures/integration/coldConversationSourceResolvers').ColdConversationSourceOwner,
  ) => void;
  readonly resolveColdToolSource?: import('../aiFeatures/integration/coldConversationSourceResolvers').ResolveColdConversationToolSource;
  readonly resolveToolSource?: ResolveConversationToolSource;
  readonly prepareVisitQuestions?: NonNullable<
    ConversationScreenProps['onSend']
  >;
  readonly renderVisitQuestions?: (
    message: DisplayMessage,
    sessionId: number,
    store: ConversationSessions,
    onRegenerate: () => void,
  ) => ReactNode;
}
