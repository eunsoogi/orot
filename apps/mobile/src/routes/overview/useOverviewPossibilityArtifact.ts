import { createOverviewReportSceneReceipt } from '../../generatedReports/overviewReportSceneReceipt';
import { useOverviewSavedReportAccess } from './useOverviewSavedReportAccess';
import type { holdOverviewSavedReportContinuity } from '../../generatedReports/overviewSavedReportContinuity';
import {
  overviewPossibilityStamp,
  ownsOverviewPossibilitySelection,
} from './overviewPossibilityOwnership';
import { hasOverviewProtectedSnapshot } from './OverviewProtectedSnapshot';
import { overviewPossibilityVisible } from './overviewPossibilityVisible';
import { useOverviewPossibilityGeneration } from './useOverviewPossibilityGeneration';
import { usePossibilityHandoff } from './startupCanonicalReportPresentation';
import { useColdPossibilityUnlock } from './useColdPossibilityUnlock';
import { loadOverviewPossibilityFollowingWriters } from './readOverviewPossibilitySelection';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { AppState } from 'react-native';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import type { Display, Inputs } from './overviewPossibilityArtifactTypes';
export type { Display } from './overviewPossibilityArtifactTypes';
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
  const openingReady = useRef(false);
  const [revision, refresh] = useState(0);
  const retireOperation = useCallback(() => {
    operation.current?.abort();
    openingReady.current = false;
    operation.current = undefined;
    continuity.current = undefined;
  }, []);
  const invalidate = useCallback(() => {
    retireOperation();
    setDisplay({ state: 'loading' });
    refresh(value => value + 1);
  }, [retireOperation]);
  const { canAccess, canPresent, accessVersion, actionVersion } =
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
      setDisplay({ state: leaseId ? 'loading' : 'empty' });
      return;
    }
    settledLease.current = undefined;
    const owner = new AbortController();
    operation.current = owner;
    let pending: typeof continuity.current;
    const owns = () =>
      operation.current === owner &&
      !owner.signal.aborted &&
      ownership?.isCurrent() !== false &&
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
    const scene = createOverviewReportSceneReceipt(owner.signal, owns);
    const read = async () => {
      if (!opening?.current() || !current()) return;
      if (!(await scene.open()) || !current()) return retire();
      const database = await openDatabase(owner.signal);
      // Opening binds no report data. A retired opener must not reach the probe
      // or start SQL; both positive witnesses still gate the first report read.
      if (!current() || !(await opening.confirm()) || !current()) return;
      if (!(await scene.confirmRead()) || !current()) return retire();
      openingReady.current = true;
      initialCheck = false;
      await loadOverviewPossibilityFollowingWriters({
        database,
        activeLease: { id: leaseId, version: leaseVersion },
        signal: owner.signal,
        current,
        isCurrentDatabase,
        overviewContinuity: {
          scene,
          owns: candidate => owns() && isCurrentDatabase(candidate),
          retained: proof => {
            pending = proof;
          },
        },
        confirmProtected: async () =>
          (await opening.confirm()) && (await scene.confirmRead()),
        stamp: artifactId && createdAt ? { artifactId, createdAt } : undefined,
        waiting: () => {
          pending = undefined;
          continuity.current = undefined;
          setDisplay({ state: 'loading' });
        },
        retire,
        publish: detail => {
          continuity.current = detail ? pending : undefined;
          settledLease.current = displayKey;
          setDisplay(detail ? { state: 'ready', detail } : { state: 'empty' });
        },
      });
    };
    read().catch(() => {
      if (current()) retire();
    });
    return () => {
      denied.current = false;
      release();
      if (operation.current === owner) retireOperation();
      else owner.abort();
    };
  }, [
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
    ownership,
    sessionId,
    store,
  ]);
  const action = actionVersion.current;
  const generationActionsCurrent = () =>
    openingReady.current &&
    actionVersion.current === action &&
    actionsCurrent?.() !== false;
  const generation = useOverviewPossibilityGeneration({
    store,
    session,
    lease,
    admitted,
    isCurrent,
    actionsCurrent: generationActionsCurrent,
    send,
  });
  const canAct = () => canAccess() && isCurrent() && generationActionsCurrent();
  const retainedPresentationCurrent = () =>
    active && !unavailable && hasOverviewProtectedSnapshot && canPresent();
  const sameKey = settledLease.current === displayKey;
  const visible = overviewPossibilityVisible({
    admitted,
    retained: retainedPresentationCurrent(),
    display,
    active,
    session,
    phase,
    lease,
    sameKey,
  });
  return {
    ...visible,
    retainedPresentationCurrent,
    snapshot:
      hasOverviewProtectedSnapshot && visible.state === 'ready'
        ? { certified: admitted, interactive: canAct(), onCovered: invalidate }
        : undefined,
    canAct,
    actionBusy: admitted && generation.busy,
    settledForHandoff:
      admitted && !!lease && visible.state !== 'loading' && sameKey,
    canCreate: generation.canCreate,
    create: generation.create,
  };
}
