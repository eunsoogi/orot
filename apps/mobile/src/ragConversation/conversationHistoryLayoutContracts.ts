import type { ReactNode } from 'react';
import type { ConversationSession } from './conversationSessions';
import type {
  ConversationHistoryRow,
  HistoryDeletionActions,
} from './ConversationHistoryScreen';

export interface ConversationHistoryLayoutProps {
  readonly deletion: HistoryDeletionActions | null;
  readonly feedback?: ReactNode;
  readonly onBack: () => void;
  readonly onOpenSelectedSession?: () => void;
  readonly onCreateSession: () => false | void;
  readonly onDeleteSession: (id: number) => void;
  readonly onOpenSavedAnalysis?: () => void;
  readonly onOpenSavedVisitQuestions?: () => void;
  readonly onSelectSession: (id: number) => false | void;
  /** Reached near the end of the listed rows; History reads its next page. */
  readonly onEndReached?: () => void;
  readonly rows: readonly ConversationHistoryRow[];
  /** Listed rows plus saved conversations on pages not read yet. */
  readonly conversationCount?: number;
  readonly returnOnCreate?: boolean;
  readonly selectedSession: ConversationSession | null;
}
