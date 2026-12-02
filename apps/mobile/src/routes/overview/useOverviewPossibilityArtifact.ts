import { useOverviewSavedReportAccess } from './useOverviewSavedReportAccess';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import type { holdOverviewSavedReportContinuity } from '../../generatedReports/overviewSavedReportContinuity';
import {
  overviewPossibilityStamp,
  ownsOverviewPossibilitySelection,
} from './overviewPossibilityOwnership';
import { overviewPossibilityVisible } from './overviewPossibilityVisible';
import { useOverviewPossibilityGeneration } from './useOverviewPossibilityGeneration';
import { usePossibilityHandoff } from './startupCanonicalReportPresentation';
import { useColdPossibilityUnlock } from './useColdPossibilityUnlock';
import { loadOverviewPossibilityFollowingWriters } from './readOverviewPossibilitySelection';
import type { SqlDatabase } from '@orot/storage';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { AppState } from 'react-native';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import type { GeneratedReportDetail } from '../../generatedReports/types';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
type Inputs = {
  readonly store: ConversationSessions;
  readonly active: boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly isCurrent: () => boolean;
  readonly actionsCurrent?: () => boolean;
  readonly openDatabase: (signal: AbortSignal) => Promise<SqlDatabase>;
  readonly isCurrentDatabase: (database: SqlDatabase) => boolean;
  readonly send?: ConversationScreenProps['onSend'];
};
export type Display =
  | { readonly state: 'empty' | 'loading' | 'error' }
  | { readonly state: 'ready'; readonly detail: GeneratedReportDetail };
export function useOverviewPossibilityArtifact({
  store,
  active,
  ownership,
  isCurrent,
  actionsCurrent,
  openDatabase,
  isCurrentDatabase,
  send,
}: Inputs) {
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
  const { artifactId, createdAt } = overviewPossibilityStamp(session);
  const [display, setDisplay] = useState<Display>({ state: 'loading' });
  const settledLease = useRef<string | undefined>(undefined);
  const { phase, displayKey: ownerKey } = usePossibilityHandoff(session, lease);
  const displayKey = JSON.stringify([ownerKey, artifactId, createdAt]);
  const operation = useRef<AbortController | undefined>(undefined);
  const continuity =
    useRef<ReturnType<typeof holdOverviewSavedReportContinuity>>(undefined);
  const [revision, refresh] = useState(0);
  const retireOperation = useCallback(() => {
    operation.current?.abort();
    operation.current = undefined;
    continuity.current = undefined;
  }, []);
  const invalidate = useCallback(() => {
    retireOperation();
    setDisplay({ state: 'loading' });
    refresh(value => value + 1);
  }, [retireOperation]);
  const { canAccess, accessVersion, actionVersion } =
    useOverviewSavedReportAccess(
      active,
      ownership,
      invalidate,
      retireOperation,
      continuity,
      actionsCurrent,
    );
  const admitted = canAccess() && !unavailable && isCurrent();
  const { denied, unlockVersion } = useColdPossibilityUnlock(
    admitted,
    isCurrent,
  );
  useEffect(() => {
    if (
      !canAccess() ||
      unavailable ||
      !isCurrent() ||
      sessionId === undefined ||
      !leaseId ||
      leaseVersion === undefined
    ) {
      settledLease.current = displayKey;
      setDisplay({ state: active && leaseId ? 'loading' : 'empty' });
      return;
    }
    settledLease.current = undefined;
    const owner = new AbortController();
    operation.current = owner;
    let pending: typeof continuity.current;
    const owns = () =>
      !owner.signal.aborted &&
      isCurrent() &&
      ownsOverviewPossibilitySelection(store, {
        sessionId,
        leaseId,
        leaseVersion,
        modelAdmission,
        artifactId,
        createdAt,
      });
    const current = () => owns() && canAccess();
    const retire = () => {
      if (owner.signal.aborted) return;
      retireOperation();
      settledLease.current = displayKey;
      // A normal phase change retires protected pixels, not the report.
      setDisplay({
        state: AppState.currentState === 'active' ? 'error' : 'loading',
      });
    };
    const release = store.subscribe(() => {
      if (!owns()) retire();
    });
    setDisplay({ state: 'loading' });
    let initialCheck = true;
    const opening = watchSavedReportNativeProtection(
      owner.signal,
      retire,
      undefined,
      () => continuity.current !== undefined && owns(),
      () => {
        if (initialCheck && current()) denied.current = true;
      },
    );
    if (opening?.current() && current()) {
      openDatabase(owner.signal)
        .then(async database => {
          if (!current() || !(await opening.confirm()) || !current()) return;
          initialCheck = false;
          return loadOverviewPossibilityFollowingWriters({
            database,
            activeLease: { id: leaseId, version: leaseVersion },
            signal: owner.signal,
            current,
            isCurrentDatabase,
            overviewContinuity: {
              owns: candidate => owns() && isCurrentDatabase(candidate),
              retained: proof => {
                pending = proof;
              },
            },
            confirmProtected: opening.confirm,
            stamp:
              artifactId && createdAt ? { artifactId, createdAt } : undefined,
            waiting: () => {
              pending = undefined;
              continuity.current = undefined;
              setDisplay({ state: 'loading' });
            },
            retire,
            publish: detail => {
              continuity.current = detail ? pending : undefined;
              settledLease.current = displayKey;
              setDisplay(
                detail ? { state: 'ready', detail } : { state: 'empty' },
              );
            },
          });
        })
        .catch(() => {
          if (current()) retire();
        });
    } else retire();
    return () => {
      denied.current = false;
      release();
      if (operation.current === owner) retireOperation();
      else owner.abort();
    };
  }, [
    active,
    accessVersion,
    canAccess,
    unavailable,
    revision,
    retireOperation,
    denied,
    unlockVersion,
    isCurrent,
    isCurrentDatabase,
    artifactId,
    createdAt,
    displayKey,
    leaseId,
    leaseVersion,
    modelAdmission,
    openDatabase,
    sessionId,
    store,
  ]);
  const renderAction = actionVersion.current;
  const generationActionsCurrent = () =>
    actionVersion.current === renderAction && actionsCurrent?.() !== false;
  const generation = useOverviewPossibilityGeneration({
    store,
    session,
    lease,
    admitted,
    isCurrent,
    actionsCurrent: generationActionsCurrent,
    send,
  });
  const canAct = () =>
    canAccess() && isCurrent() && actionsCurrent?.() !== false;
  const visible = overviewPossibilityVisible({
    admitted,
    display,
    active,
    session,
    phase,
    lease,
    sameKey: settledLease.current === displayKey,
  });
  return {
    ...visible,
    canAct,
    actionBusy: admitted && generation.busy,
    settledForHandoff:
      admitted &&
      Boolean(lease) &&
      visible.state !== 'loading' &&
      settledLease.current === displayKey,
    canCreate: generation.canCreate,
    create: generation.create,
  };
}
