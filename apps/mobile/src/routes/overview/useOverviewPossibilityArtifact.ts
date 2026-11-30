import { useColdPossibilityUnlock } from './useColdPossibilityUnlock';
import { readOverviewPossibilitySelection } from './readOverviewPossibilitySelection';
import type { SqlDatabase } from '@orot/storage';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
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
  const modelAdmission = session?.modelSelectionAdmissionRevision;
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
  const [display, setDisplay] = useState<Display>({ state: 'empty' });
  const admitted = active && phase === 'active' && !unavailable && isCurrent();
  const { denied, unlockVersion } = useColdPossibilityUnlock(
    admitted,
    isCurrent,
  );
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
    let initialCheck = true;
    const opening = watchSavedReportNativeProtection(
      owner.signal,
      retire,
      undefined,
      undefined,
      () => {
        if (initialCheck && current()) denied.current = true;
      },
    );
    if (opening?.current() && current()) {
      openDatabase(owner.signal)
        .then(async database => {
          if (!current() || !(await opening.confirm()) || !current()) return;
          initialCheck = false;
          let published = false;
          const load = async () => {
            try {
              const detail = await readOverviewPossibilitySelection({
                database,
                activeLease: { id: leaseId, version: leaseVersion },
                signal: owner.signal,
                isCurrentDatabase: candidate =>
                  current() && isCurrentDatabase(candidate),
                retireSelection: reason => {
                  if (reason !== 'writer' || !published || !current())
                    return retire();
                  // The retired proof never becomes current again. A new
                  // protected read waits for the writer on this same owner.
                  published = false;
                  setDisplay({ state: 'loading' });
                  load();
                },
                confirmProtected: opening.confirm,
                stamp:
                  artifactId && createdAt
                    ? { artifactId, createdAt }
                    : undefined,
              });
              if (!current()) return;
              published = Boolean(detail);
              setDisplay(
                detail ? { state: 'ready', detail } : { state: 'empty' },
              );
            } catch {
              if (current()) retire();
            }
          };
          return load();
        })
        .catch(() => {
          if (current()) retire();
        });
    } else retire();
    return () => {
      denied.current = false;
      release();
      owner.abort();
    };
  }, [
    active,
    admitted,
    denied,
    unlockVersion,
    isCurrent,
    isCurrentDatabase,
    artifactId,
    createdAt,
    leaseId,
    leaseVersion,
    modelAdmission,
    openDatabase,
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
  };
}
