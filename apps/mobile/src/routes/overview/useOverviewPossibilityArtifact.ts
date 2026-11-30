import { readOverviewPredecessorPossibility } from './readOverviewPredecessorPossibility';
import type { SqlDatabase } from '@orot/storage';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { readLatestOwnedPossibility } from '../../generatedReports/readLatestOwnedPossibility';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import { awaitIndependentReadSettlement } from '../../storage/protectedReadEpoch';
import type { GeneratedReportDetail } from '../../generatedReports/types';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { immediateConversationChoices } from '../../ragConversation/immediateConversationChoices';
import {
  canSelectConversationChoice,
  selectConversationChoice,
} from '../../ragConversation/selectConversationChoice';

type Inputs = {
  readonly store: ConversationSessions;
  readonly active: boolean;
  readonly isCurrent: () => boolean;
  readonly openDatabase: (signal: AbortSignal) => Promise<SqlDatabase>;
  readonly isCurrentDatabase: (database: SqlDatabase) => boolean;
  readonly send?: ConversationScreenProps['onSend'];
};

type Display =
  | { readonly state: 'empty' | 'loading' | 'error' }
  | { readonly state: 'ready'; readonly detail: GeneratedReportDetail };

function subscribePhase(change: () => void) {
  const subscription = AppState.addEventListener('change', change);
  return () => subscription.remove();
}
const phaseSnapshot = () => AppState.currentState;

/** Never load saved output on render or turn a visible local record into dispatch permission. */
export function useOverviewPossibilityArtifact({
  store,
  active,
  isCurrent,
  openDatabase,
  isCurrentDatabase,
  send,
}: Inputs) {
  const phase = useSyncExternalStore(subscribePhase, phaseSnapshot);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const session = snapshot.sessions.find(row => row.id === snapshot.activeId);
  const lease = session && store.savedReportLease(session.id);
  const sessionId = session?.id;
  const leaseId = lease?.id;
  const leaseVersion = lease?.version;
  const unavailable = Boolean(
    session?.quarantined ||
    session?.restoring ||
    session?.restoreFailed ||
    session?.modelSelectionPending ||
    session?.modelSelectionFailed ||
    session?.leaseRefreshRequired,
  );
  const latest = session?.messages
    .slice()
    .reverse()
    .find(row => row.committedPossibilityOriginal);
  const artifactId = latest?.retainedTurnId;
  const createdAt = latest?.committedPossibilityCreatedAt;
  const [request, setRequest] = useState(0);
  const [display, setDisplay] = useState<Display>({ state: 'empty' });
  const admitted = active && phase === 'active' && !unavailable && isCurrent();
  useEffect(() => {
    if (
      !admitted ||
      sessionId === undefined ||
      !leaseId ||
      leaseVersion === undefined
    ) {
      setDisplay({ state: active && leaseId ? 'loading' : 'empty' });
      return;
    }
    const owner = new AbortController();
    const current = () => {
      if (
        owner.signal.aborted ||
        AppState.currentState !== 'active' ||
        !isCurrent()
      )
        return false;
      const now = store.getSnapshot();
      const row = now.sessions.find(item => item.id === sessionId);
      const attached = store.savedReportLease(sessionId);
      return (
        store.ownsActiveSession(sessionId) &&
        now.activeId === sessionId &&
        Boolean(row) &&
        !row?.quarantined &&
        !row?.restoring &&
        !row?.restoreFailed &&
        !row?.modelSelectionPending &&
        !row?.modelSelectionFailed &&
        !row?.leaseRefreshRequired &&
        attached?.id === leaseId &&
        attached.version === leaseVersion
      );
    };
    const retire = () => {
      if (owner.signal.aborted) return;
      owner.abort();
      // The same report may be re-admitted on return; a normal phase change
      // is not a failed read and never leaves the old protected pixels visible.
      setDisplay({
        state: AppState.currentState === 'active' ? 'error' : 'loading',
      });
    };
    const release = store.subscribe(() => {
      if (!current()) retire();
    });
    setDisplay({ state: 'loading' });
    // Protect the opening wait too; lock/unlock must not revive its old owner.
    const opening = watchSavedReportNativeProtection(owner.signal, retire);
    if (opening?.current() && current()) {
      openDatabase(owner.signal)
        .then(async database => {
          if (!current()) return null;
          if (!isCurrentDatabase(database))
            throw new Error('Report database owner is unavailable.');
          // A writer held during foreground entry is not a failed read.
          // Wait once for this same protected owner, cancellable with this mount.
          if (
            !(await awaitIndependentReadSettlement(
              database,
              undefined,
              owner.signal,
            )) ||
            !current() ||
            !isCurrentDatabase(database)
          )
            throw new Error('Report database owner is unavailable.');
          const activeLease = { id: leaseId, version: leaseVersion };
          const admission = {
            isCurrentDatabase: (candidate: SqlDatabase) =>
              current() && isCurrentDatabase(candidate),
            retireSelection: retire,
          };
          const stamp =
            artifactId && createdAt ? { artifactId, createdAt } : undefined;
          const detail = await readLatestOwnedPossibility(
            database,
            activeLease,
            owner.signal,
            admission,
            stamp,
          );
          return detail || stamp || !current()
            ? detail
            : readOverviewPredecessorPossibility(
                database,
                activeLease,
                owner.signal,
                admission,
                opening.confirm,
              );
        })
        .then(detail => {
          if (!current()) return;
          setDisplay(detail ? { state: 'ready', detail } : { state: 'empty' });
        })
        .catch(() => {
          if (current()) retire();
        })
        .finally(opening.dispose);
    } else retire();
    return () => {
      release();
      owner.abort();
    };
  }, [
    active,
    admitted,
    isCurrent,
    isCurrentDatabase,
    artifactId,
    createdAt,
    leaseId,
    leaseVersion,
    openDatabase,
    request,
    sessionId,
    store,
  ]);

  const canCreate = Boolean(
    admitted &&
    send &&
    lease &&
    session &&
    !session.dailyReport &&
    canSelectConversationChoice(store, session),
  );
  const create = () => {
    if (!canCreate || !send || !session || !lease) return;
    const current = () => {
      const attached = store.savedReportLease(session.id);
      return (
        isCurrent() &&
        AppState.currentState === 'active' &&
        store.ownsActiveSession(session.id) &&
        attached?.id === lease.id &&
        attached.version === lease.version &&
        !store.getSnapshot().sessions.find(row => row.id === session.id)
          ?.dailyReport
      );
    };
    immediateConversationChoices(
      store,
      session.id,
      {
        possibilities: () => {
          selectConversationChoice(store, 'possibilities', current);
        },
      },
      send,
      undefined,
      current,
    )?.possibilities?.();
  };
  const visible: Display = !admitted
    ? {
        state:
          active &&
          (session?.restoring ||
            session?.modelSelectionPending ||
            (phase !== 'active' && lease))
            ? 'loading'
            : 'empty',
      }
    : display.state === 'ready' &&
        display.detail.possibilityOriginalCurrent?.() !== true
      ? { state: 'error' }
      : display;
  return {
    ...visible,
    canCreate,
    create,
    retry: () => setRequest(value => value + 1),
  };
}
