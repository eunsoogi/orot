import type { SqlDatabase } from '@orot/storage';
import type { GeneratedReportDetail } from '../../generatedReports/types';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';

export type Inputs = {
  readonly store: ConversationSessions;
  readonly active: boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly isCurrent: () => boolean;
  readonly actionsCurrent?: () => boolean;
  readonly openDatabase: (signal: AbortSignal) => Promise<SqlDatabase>;
  readonly prepareDatabase?: (database: SqlDatabase) => Promise<void>;
  readonly isCurrentDatabase: (database: SqlDatabase) => boolean;
  readonly send?: ConversationScreenProps['onSend'];
};
export type Display =
  | { readonly state: 'empty' | 'loading' | 'error' }
  | { readonly state: 'ready'; readonly detail: GeneratedReportDetail };

export type ShownOwner = Readonly<{
  sessionId: number;
  database: SqlDatabase;
}>;
