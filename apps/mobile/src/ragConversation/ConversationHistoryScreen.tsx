import { dateDisplayFormatter, formatLocaleDate } from '../i18n/dateDisplay';
import { useSyncExternalStore } from 'react';
import { useConversationSessions } from './ConversationSessionsContext';
import type { ConversationSessions } from './conversationSessions';
import { ConversationHistoryLayout } from './ConversationHistoryLayout';
import { ConversationHistoryRecovery } from './ConversationHistoryRecovery';
import { useHistoryReads } from './useHistoryReads';
import { t } from '../i18n';
import { navigationText } from '../i18n/navigation';
import { presentConfirmation } from '../ui/confirmDialog';

export interface ConversationHistoryRow {
  readonly id: number;
  readonly title: string;
  readonly time: string;
  readonly section: string;
  readonly selected: boolean;
}

export interface HistoryDeletionActions {
  readonly title?: string;
  readonly undo: () => void;
  readonly confirm?: () => void;
}

function dayLabel(value: string) {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const key = (item: Date) => formatLocaleDate(item, 'ko-KR');
  return key(date) === key(today)
    ? t('ragConversation.history.today')
    : key(date) === key(yesterday)
      ? t('ragConversation.history.yesterday')
      : key(date);
}

export type ConversationHistoryCallbacks = {
  readonly onBack: () => void;
  readonly onOpenSelectedSession?: () => void;
  readonly onOpenSavedAnalysis?: () => void;
  readonly onOpenSavedVisitQuestions?: () => void;
};

/** Legacy surfaces use the same renderer with the surrounding provider store. */
export function ConversationHistoryScreen(props: ConversationHistoryCallbacks) {
  const store = useConversationSessions();
  return <ConversationHistoryContent {...props} store={store} />;
}

/** Loads retained sessions locally; opening history never starts inference. */
export function ConversationHistoryContent({
  store,
  onBack,
  onOpenSelectedSession,
  onOpenSavedAnalysis,
  onOpenSavedVisitQuestions,
  canAct,
  onDeleteOwnedSession,
}: ConversationHistoryCallbacks & {
  readonly store: ConversationSessions;
  /** One stock route admission for new, select, and inline list actions. */
  readonly canAct?: () => boolean;
  readonly onDeleteOwnedSession?: (id: number) => void;
}) {
  const reads = useHistoryReads(store);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  // Restored sessions can arrive newest first, so insertion order is not chronology.
  const rows = [...state.sessions]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)
    .map(session => ({
      id: session.id,
      title: session.title,
      selected: session.id === state.activeId,
      time: dateDisplayFormatter('ko-KR', {
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(session.createdAt)),
      section: dayLabel(session.createdAt),
    }));
  const selectedSession = state.sessions.find(
    session => session.id === state.activeId,
  );
  const deleted = state.deleted;
  // The quarantine clears the private title. Use only creation metadata and
  // a local row number to distinguish even two entries created together.
  const deletedLabel =
    deleted?.handle !== undefined
      ? t('ragConversation.history.pendingDeleteTarget', {
          number: String(deleted.session.id),
          time: dateDisplayFormatter('ko-KR', {
            dateStyle: 'short',
            timeStyle: 'medium',
          }).format(new Date(deleted.session.createdAt)),
        })
      : undefined;
  const error = state.sessions.find(
    session => session.deletionError,
  )?.deletionError;

  return (
    <ConversationHistoryLayout
      feedback={
        <ConversationHistoryRecovery
          deletionError={error}
          restoreFailed={reads.restoreFailed}
          onRetryRestore={() => {
            if (canAct?.() !== false) reads.retry();
          }}
        />
      }
      deletion={
        deleted && {
          undo: () => {
            if (canAct?.() !== false) store.undoRemove();
          },
          title: deletedLabel,
          ...(deletedLabel &&
            deleted.handle?.version !== null && {
              confirm: () => {
                if (canAct?.() === false) return;
                const label = t('ragConversation.history.confirmDelete');
                const message = deleted.handle
                  ? t('ragConversation.history.confirmDeleteMessage', {
                      target: deletedLabel,
                    })
                  : t('ragConversation.history.confirmDeleteLocalMessage', {
                      target: deletedLabel,
                    });
                presentConfirmation(label, message, [
                  { text: navigationText.cancel.label, style: 'cancel' },
                  {
                    text: label,
                    style: 'destructive',
                    onPress: () => {
                      if (canAct?.() !== false) store.confirmRemove(deleted);
                    },
                  },
                ]);
              },
            }),
        }
      }
      onBack={onBack}
      onOpenSelectedSession={onOpenSelectedSession}
      returnOnCreate={Boolean(canAct)}
      onCreateSession={() => {
        if (canAct?.() === false) return false;
        store.create();
      }}
      onDeleteSession={id => {
        if (canAct?.() === false) return;
        if (onDeleteOwnedSession) onDeleteOwnedSession(id);
        else store.remove(id);
      }}
      onOpenSavedAnalysis={
        onOpenSavedAnalysis &&
        (() => {
          if (canAct?.() !== false) onOpenSavedAnalysis();
        })
      }
      onOpenSavedVisitQuestions={
        onOpenSavedVisitQuestions &&
        (() => {
          if (canAct?.() !== false) onOpenSavedVisitQuestions();
        })
      }
      onSelectSession={id => {
        if (
          canAct &&
          (!canAct() ||
            !store.getSnapshot().sessions.some(item => item.id === id))
        )
          return false;
        store.select(id);
      }}
      onEndReached={reads.loadNextPage}
      rows={rows}
      conversationCount={rows.length + (store.historyUnlisted?.() ?? 0)}
      selectedSession={selectedSession ?? null}
    />
  );
}
