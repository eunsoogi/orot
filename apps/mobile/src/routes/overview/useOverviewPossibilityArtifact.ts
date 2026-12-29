import { useVisibilityReread } from './subscribeVisibilityReread';
import { useOverviewSavedReportAccess } from './useOverviewSavedReportAccess';
import { ownsOverviewPossibilitySelection } from './overviewPossibilityOwnership';
import * as visibleMod from './overviewPossibilityVisible';
import { useOverviewPossibilityGeneration } from './useOverviewPossibilityGeneration';
import { usePossibilityHandoff } from './startupCanonicalReportPresentation';
import { loadStartupOrLivePossibility } from './loadStartupOrLivePossibility';
import { useStartupReportHandoff } from './StartupOverviewReportViews';
import { useOverviewPossibilityWithdrawal } from './overviewPossibilityWithdrawal';
import { useShownReport } from './useShownReport';
import { possibilityInlineErrorState } from './overviewInlineErrorOwnership';
import { useHeldPossibilitySelection } from './useHeldPossibilitySelection';
import { useResumeSkippedRead } from './useResumeSkippedRead';
import { useCallback, useEffect, useRef, useState } from 'react';
import type * as T from './overviewPossibilityArtifactTypes';
export type { Display } from './overviewPossibilityArtifactTypes';
export function useOverviewPossibilityArtifact(inputs: T.Inputs) {
  const { store, active, ownership, isCurrent, actionsCurrent } = inputs;
  const { openDatabase, prepareDatabase, isCurrentDatabase, send } = inputs;
  const startup = useStartupReportHandoff();
  const [display, setDisplay] = useState<T.Display>({ state: 'loading' });
  const operation = useRef<AbortController | undefined>(undefined);
  const [revision, refresh] = useState(0);
  const retireOperation = useCallback(() => {
    operation.current?.abort();
    operation.current = undefined;
  }, []);
  const reread = useCallback(
    (clear: boolean) => {
      retireOperation();
      settledLease.current = undefined;
      if (clear) {
        shownOwner.current = undefined;
        setDisplay({ state: 'loading' });
      }
      refresh(value => value + 1);
    },
    [retireOperation],
  );
  const invalidate = useCallback(() => reread(true), [reread]);
  const revalidate = useCallback(() => reread(false), [reread]);
  const withdrawal = useOverviewPossibilityWithdrawal();
  const { sourceDeleted, track, tracked } = useShownReport(
    invalidate,
    withdrawal.source,
  );
  const { live, liveLease, session, lease, artifactId, createdAt, holding } =
    useHeldPossibilitySelection(store, tracked);
  const sessionId = session?.id;
  const modelAdmission = session?.modelSelectionAdmissionRevision;
  const { id: leaseId, version: leaseVersion } = lease ?? {};
  const { modelUnready, unavailable, done } = visibleMod.possibilityGate(
    session,
    leaseId,
  );
  const settledLease = useRef<string | undefined>(undefined);
  const shownOwner = useRef<T.ShownOwner | undefined>(undefined);
  const { phase, displayKey: ownerKey } = usePossibilityHandoff(session, lease);
  const displayKey = JSON.stringify([ownerKey, artifactId, createdAt]);
  const access = useOverviewSavedReportAccess(
    active,
    ownership,
    invalidate,
    retireOperation,
    () => settledLease.current === displayKey,
    actionsCurrent,
    sourceDeleted,
  );
  useVisibilityReread(invalidate, revalidate, withdrawal.visibility);
  const { canAccess, canPresent, ownsData } = access;
  const skip = useResumeSkippedRead(revalidate, ownsData, isCurrent);
  const admitted = canAccess() && !unavailable && isCurrent();
  useEffect(() => {
    track(undefined);
    const clearShown = (next: T.Display) => {
      shownOwner.current = undefined;
      setDisplay(next);
    };
    if (
      skip(!ownsData() || !isCurrent()) ||
      unavailable ||
      sessionId === undefined ||
      !leaseId ||
      leaseVersion === undefined
    ) {
      settledLease.current = displayKey;
      clearShown({ state: leaseId ? 'loading' : 'empty' });
      return;
    }
    settledLease.current = undefined;
    const owner = (operation.current = new AbortController());
    const owns = () =>
      operation.current === owner &&
      !owner.signal.aborted &&
      ownsOverviewPossibilitySelection(
        store,
        {
          sessionId,
          leaseId,
          leaseVersion,
          modelAdmission,
          artifactId,
          createdAt,
        },
        holding.current,
      );
    const retire = () => {
      if (operation.current !== owner || owner.signal.aborted) return;
      retireOperation();
      settledLease.current = displayKey;
      withdrawal.clear();
      clearShown({ state: 'error' });
    };
    setDisplay(visibleMod.keepReady);
    const read = async () => {
      const database = await openDatabase(owner.signal);
      if (!owns()) return retire();
      if (!isCurrentDatabase(database)) {
        retireOperation();
        return clearShown({ state: 'loading' });
      }
      const observed = withdrawal.read(database, sessionId);
      await loadStartupOrLivePossibility({
        startup: startup(),
        database,
        prepareDatabase,
        activeLease: { id: leaseId, version: leaseVersion },
        signal: owner.signal,
        current: owns,
        isCurrentDatabase,
        overviewContinuity: {
          owns: candidate => owns() && isCurrentDatabase(candidate),
        },
        stamp: observed.stamp(artifactId, createdAt),
        observeShown: observed.observeShown,
        waiting: () => setDisplay(visibleMod.keepReady),
        retire,
        publish: detail => {
          settledLease.current = displayKey;
          track(observed.settle(Boolean(detail)), sessionId);
          shownOwner.current = detail ? { sessionId, database } : undefined;
          setDisplay(detail ? { state: 'ready', detail } : { state: 'empty' });
        },
      });
    };
    read().catch(retire);
    return () =>
      operation.current === owner ? retireOperation() : owner.abort();
  }, [
    holding,
    skip,
    ownsData,
    unavailable,
    revision,
    retireOperation,
    isCurrent,
    isCurrentDatabase,
    artifactId,
    createdAt,
    displayKey,
    leaseId,
    leaseVersion,
    modelAdmission,
    openDatabase,
    prepareDatabase,
    ownership,
    sessionId,
    startup,
    store,
    track,
    withdrawal,
  ]);
  const generation = useOverviewPossibilityGeneration({
    store,
    session: live,
    lease: liveLease,
    admitted:
      admitted &&
      access.canPresentAction() &&
      !modelUnready &&
      session === live,
    isCurrent,
    actionsCurrent: access.canActForCurrentRender,
    presentable: isCurrent() && access.canPresentAction(),
    ownership,
    send,
  });
  const canAct = () => isCurrent() && access.canActForCurrentRender();
  const sameKey = settledLease.current === displayKey;
  const keptCurrent = () =>
    visibleMod.isPossibilityKept(sameKey, sessionId, {
      shown: shownOwner.current,
      isCurrentDatabase,
      ownsData,
      isCurrent,
    });
  const kept = keptCurrent();
  const retainedPresentationCurrent = () =>
    active && !unavailable && (canPresent() || keptCurrent());
  const visible = visibleMod.overviewPossibilityVisible({
    admitted,
    retained: retainedPresentationCurrent(),
    display,
    active,
    session,
    phase,
    lease,
    sameKey,
    kept,
  });
  const inline = possibilityInlineErrorState(
    store,
    live,
    Boolean(generation.retryRollback),
  );
  return {
    ...visible,
    ...inline,
    startFailure: generation.startFailure,
    withdrawal:
      visible.state === 'empty' && sameKey && admitted && canPresent()
        ? withdrawal.reason(sessionId, isCurrentDatabase)
        : undefined,
    retainedPresentationCurrent,
    settledWithoutArchiveLease: !leaseId,
    refreshing: visible.state === 'ready' && kept,
    canAct,
    actionBusy:
      generation.held || (admitted && !modelUnready && generation.busy),
    settledForHandoff:
      visible.state !== 'loading' &&
      sameKey &&
      (lease
        ? admitted && (!modelUnready || visible.state === 'ready')
        : done && canAccess() && isCurrent()),
    canCreate: generation.canCreate,
    create: generation.create,
    retryRollback: generation.retryRollback,
    createBlocked: active ? generation.blocked : undefined,
    recoverCreate: active ? generation.recover : undefined,
    reload:
      display.state === 'error' || visible.state === 'loading'
        ? () => (canAct() ? invalidate() : undefined)
        : undefined,
  };
}
