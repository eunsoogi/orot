import type { ReactNode } from 'react';
import type {
  DailyReportIdentity,
  DailyReportContextRequest,
} from '@orot/domain';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { createDailyReportFeature } from './dailyReportFeature';
import type { AiFeatureServices } from './featureServices';
import type { ConversationEntryContext } from './conversationIntent';

/** Boundaries for displaying and retaining a report within a conversation. */
export interface DailyReportRouteProps {
  /** Live quick-choice authority only; never persisted or inferred from route entry. */
  readonly claimRequestedStart?: () => boolean;
  readonly feature: ReturnType<typeof createDailyReportFeature>;
  readonly initialIdentity?: DailyReportIdentity;
  readonly initialOperation?: ReturnType<
    ReturnType<typeof createDailyReportFeature>['start']
  >;
  readonly reminder?: boolean;
  readonly providerSelection: ReactNode;
  readonly onBack: () => void;
  readonly onSelectToday?: (
    request: DailyReportContextRequest,
  ) => Promise<void>;
  readonly onChat: (
    target: NonNullable<ConversationEntryContext['dailyReport']>,
  ) => void;
  readonly resolveSources?: AiFeatureServices['dailyReportSources'];
  readonly onOpenSource?: (source: EvidenceReference) => void;
  readonly navigationRouteKey?: string;
  readonly onNavigationStateChange?: import('./useAiFeatureNavigationState').AiFeatureNavigationStateChange;
  readonly ownsOperation?: boolean;
  readonly inline?: boolean;
  readonly showTodaySelection?: boolean;
  readonly expectedReport?: NonNullable<
    ConversationEntryContext['dailyReport']
  >;
  readonly onTaskIdentity?: (identity: DailyReportIdentity) => Promise<void>;
  readonly onTaskResult?: (
    target: NonNullable<ConversationEntryContext['dailyReport']>,
  ) => Promise<void>;
  readonly taskRevision?: number;
  /** Whether the one-time v3 scope upgrade sheet may open before generating.
   * Summaries requested inside Conversation must pass false. */
  readonly scopeUpgradeEnabled?: boolean;
  readonly scopeUpgradeServices?: import('../../agent/execution/dailyReportScopeUpgrade').DailyReportScopeUpgradeServices;
}
