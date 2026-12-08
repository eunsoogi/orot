import { useVisibilityReread } from './subscribeVisibilityReread';
import { useOverviewSavedReportAccess } from './useOverviewSavedReportAccess';
import { ownsOverviewPossibilitySelection } from './overviewPossibilityOwnership';
import {
  isPossibilityKept,
  keepReady,
  overviewPossibilityVisible,
  possibilityGate,
} from './overviewPossibilityVisible';
import { useOverviewPossibilityGeneration } from './useOverviewPossibilityGeneration';
import { usePossibilityHandoff } from './startupCanonicalReportPresentation';
import { loadStartupOrLivePossibility } from './loadStartupOrLivePossibility';
import { useStartupReportHandoff } from './StartupOverviewReportViews';
import { shownReportPresence } from './shownReportPresence';
import { useShownReport } from './useShownReport';
import { useHeldPossibilitySelection } from './useHeldPossibilitySelection';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Display, Inputs } from './overviewPossibilityArtifactTypes';
import type { ShownOwner } from './overviewPossibilityArtifactTypes';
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
  const startup = useStartupReportHandoff();
  const [display, setDisplay] = useState<Display>({ state: 'loading' });
  const operation = useRef<AbortController | undefined>(undefined);
  const [revision, refresh] = useState(0);
  const retireOperation = useCallback(() => {
    operation.current?.abort();
    operation.current = undefined;
  }, []);
  // `invalidate` drops the shown report at once (local clear, a deletion
  // that reaches it, a lost route, a hide); `revalidate` keeps it until the
  // new read settles, unsettled in the same step so it never flashes a failure.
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
  const { sourceDeleted, track, tracked } = useShownReport(invalidate);
  const { live, liveLease, session, lease, artifactId, createdAt, holding } =
    useHeldPossibilitySelection(store, tracked);
  const sessionId = session?.id;
  const modelAdmission = session?.modelSelectionAdmissionRevision;
  const leaseId = lease?.id;
  const leaseVersion = lease?.version;
  const { modelUnready, unavailable } = possibilityGate(session, leaseId);
  const settledLease = useRef<string | undefined>(undefined);
  const shownOwner = useRef<ShownOwner | undefined>(undefined);
  const { phase, displayKey: ownerKey } = usePossibilityHandoff(session, lease);
  const displayKey = JSON.stringify([ownerKey, artifactId, createdAt]);
  const { canAccess, canPresent, ownsData, actionVersion } =
    useOverviewSavedReportAccess(
      active,
      ownership,
      invalidate,
      retireOperation,
      () => settledLease.current === displayKey,
      actionsCurrent,
      sourceDeleted,
    );
  useVisibilityReread(invalidate, revalidate);
  const admitted = canAccess() && !unavailable && isCurrent();
  useEffect(() => {
    track(undefined);
    const clearShown = (next: Display) => {
      shownOwner.current = undefined;
      setDisplay(next);
    };
    if (
      !ownsData() ||
      unavailable ||
      !isCurrent() ||
      sessionId === undefined ||
      !leaseId ||
      leaseVersion === undefined
    ) {
      settledLease.current = displayKey;
      clearShown({ state: leaseId ? 'loading' : 'empty' });
      return;
    }
    settledLease.current = undefined;
    const owner = new AbortController();
    operation.current = owner;
    // Data ownership is the exact session selection and this operation.
    // Covering or leaving the route retires actions, not an admitted read;
    // unmount and selection changes abort it through the effect cleanup.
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
      if (owner.signal.aborted) return;
      retireOperation();
      settledLease.current = displayKey;
      clearShown({ state: 'error' });
    };
    setDisplay(keepReady);
    const read = async () => {
      const database = await openDatabase(owner.signal);
      if (operation.current !== owner || owner.signal.aborted) return;
      // #3260: an operation that is still this effect's own but no longer
      // owns its selection would otherwise stay on loading with no read left
      // to settle it. It ends in a failed read with its reload.
      if (!owns()) return retire();
      // A replaced database revokes the kept report (#3172).
      if (!isCurrentDatabase(database)) {
        retireOperation();
        return clearShown({ state: 'loading' });
      }
      const presence = shownReportPresence(database);
      let shownArtifacts = 0;
      await loadStartupOrLivePossibility({
        startup: startup(),
        database,
        activeLease: { id: leaseId, version: leaseVersion },
        signal: owner.signal,
        current: owns,
        isCurrentDatabase,
        overviewContinuity: {
          owns: candidate => owns() && isCurrentDatabase(candidate),
        },
        stamp: artifactId && createdAt ? { artifactId, createdAt } : undefined,
        observeShown: (_session, shownArtifact) => {
          shownArtifacts++;
          presence.showArtifact(shownArtifact);
        },
        waiting: () => setDisplay(keepReady),
        retire,
        publish: detail => {
          settledLease.current = displayKey;
          // A report whose artifact is unknown follows every deletion.
          track(detail && !shownArtifacts ? undefined : presence, sessionId);
          shownOwner.current = detail ? { sessionId, database } : undefined;
          setDisplay(detail ? { state: 'ready', detail } : { state: 'empty' });
        },
      });
    };
    read().catch(() => {
      if (owns()) retire();
    });
    return () => {
      if (operation.current === owner) retireOperation();
      else owner.abort();
    };
  }, [
    holding,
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
    ownership,
    sessionId,
    startup,
    store,
    track,
  ]);
  // #3150: requesting a new report is independent of reading the saved one.
  // A failed or pending saved-report read never locks it; ownership, the
  // live session, foreground access and the in-flight guard still do.
  const action = actionVersion.current;
  const generationActionsCurrent = () =>
    actionVersion.current === action && actionsCurrent?.() !== false;
  const generation = useOverviewPossibilityGeneration({
    store,
    // Actions follow the live selection, never a held one.
    session: live,
    lease: liveLease,
    admitted: admitted && !modelUnready && session === live,
    isCurrent,
    actionsCurrent: generationActionsCurrent,
    send,
  });
  const canAct = () => canAccess() && isCurrent() && generationActionsCurrent();
  const sameKey = settledLease.current === displayKey;
  const keptCurrent = () =>
    isPossibilityKept(settledLease.current === displayKey, sessionId, {
      shown: shownOwner.current,
      isCurrentDatabase,
      ownsData,
      isCurrent,
    });
  const kept = keptCurrent();
  const retainedPresentationCurrent = () =>
    active && !unavailable && (canPresent() || keptCurrent());
  const visible = overviewPossibilityVisible({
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
  return {
    ...visible,
    retainedPresentationCurrent,
    // A kept report's citations wait for the new read instead of ignoring taps.
    refreshing: visible.state === 'ready' && kept,
    canAct,
    actionBusy: admitted && !modelUnready && generation.busy,
    // #3260: when the model selection finished without attaching a
    // conversation, no lease is coming and the card's own result is final;
    // it takes over from the startup preview.
    settledForHandoff:
      visible.state !== 'loading' &&
      sameKey &&
      (lease
        ? admitted && !modelUnready
        : canAccess() &&
          isCurrent() &&
          session?.modelSelectionFailed === true &&
          !session.modelSelectionPending &&
          !session.restoring),
    canCreate: generation.canCreate,
    create: generation.create,
    createBlocked: active ? generation.blocked : undefined,
    recoverCreate: active ? generation.recover : undefined,
    // Only a failed saved read can be read again; a conversation error is
    // recovered through the conversation instead.
    reload: display.state === 'error' ? invalidate : undefined,
  };
}
