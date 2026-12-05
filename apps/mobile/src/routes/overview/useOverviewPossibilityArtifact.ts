import { subscribeConversationVisibility } from '../../storage/conversationVisibilityEvents';
import { useOverviewSavedReportAccess } from './useOverviewSavedReportAccess';
import { ownsOverviewPossibilitySelection } from './overviewPossibilityOwnership';
import { overviewPossibilityVisible } from './overviewPossibilityVisible';
import { useOverviewPossibilityGeneration } from './useOverviewPossibilityGeneration';
import { usePossibilityHandoff } from './startupCanonicalReportPresentation';
import { loadStartupOrLivePossibility } from './loadStartupOrLivePossibility';
import { useStartupReportHandoff } from './StartupOverviewReportViews';
import { shownReportPresence } from './shownReportPresence';
import { useShownReport } from './useShownReport';
import { useHeldPossibilitySelection } from './useHeldPossibilitySelection';
import { useCallback, useEffect, useRef, useState } from 'react';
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
  const startup = useStartupReportHandoff();
  const [display, setDisplay] = useState<Display>({ state: 'loading' });
  const operation = useRef<AbortController | undefined>(undefined);
  const openingReady = useRef(false);
  const [revision, refresh] = useState(0);
  const retireOperation = useCallback(() => {
    operation.current?.abort();
    openingReady.current = false;
    operation.current = undefined;
  }, []);
  const invalidate = useCallback(() => {
    retireOperation();
    setDisplay({ state: 'loading' });
    refresh(value => value + 1);
  }, [retireOperation]);
  const { sourceDeleted, track, tracked, dependsOnSession } =
    useShownReport(invalidate);
  const { live, liveLease, session, lease, artifactId, createdAt, holding } =
    useHeldPossibilitySelection(store, tracked);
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
  const settledLease = useRef<string | undefined>(undefined);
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
  // Hiding or deleting this conversation announces itself; re-read then.
  // Without its own stamp the widget may show a predecessor conversation's
  // report, so any conversation change re-reads. So does a conversation
  // that a cited earlier answer or research result belongs to. Otherwise
  // another conversation's visibility change leaves this report untouched.
  useEffect(
    () =>
      subscribeConversationVisibility(changed => {
        if (
          changed === undefined ||
          changed === leaseId ||
          !artifactId ||
          dependsOnSession(changed)
        )
          invalidate();
      }),
    [artifactId, dependsOnSession, invalidate, leaseId],
  );
  const admitted = canAccess() && !unavailable && isCurrent();
  useEffect(() => {
    track(undefined);
    if (
      !ownsData() ||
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
    const current = () => owns();
    const retire = () => {
      if (owner.signal.aborted) return;
      retireOperation();
      settledLease.current = displayKey;
      setDisplay({
        state: 'error',
      });
    };
    setDisplay({ state: 'loading' });
    const read = async () => {
      const database = await openDatabase(owner.signal);
      if (!current() || !isCurrentDatabase(database)) return;
      openingReady.current = true;
      const presence = shownReportPresence(database);
      let shownArtifacts = 0;
      await loadStartupOrLivePossibility({
        startup: startup(),
        database,
        activeLease: { id: leaseId, version: leaseVersion },
        signal: owner.signal,
        current,
        isCurrentDatabase,
        overviewContinuity: {
          owns: candidate => owns() && isCurrentDatabase(candidate),
        },
        stamp: artifactId && createdAt ? { artifactId, createdAt } : undefined,
        observeShown: (_session, shownArtifact) => {
          shownArtifacts++;
          presence.showArtifact(shownArtifact);
        },
        waiting: () => {
          setDisplay({ state: 'loading' });
        },
        retire,
        publish: detail => {
          settledLease.current = displayKey;
          // A report whose artifact is unknown follows every deletion.
          track(detail && !shownArtifacts ? undefined : presence, sessionId);
          setDisplay(detail ? { state: 'ready', detail } : { state: 'empty' });
        },
      });
    };
    read().catch(() => {
      if (current()) retire();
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
  const action = actionVersion.current;
  const generationActionsCurrent = () =>
    openingReady.current &&
    actionVersion.current === action &&
    actionsCurrent?.() !== false;
  const generation = useOverviewPossibilityGeneration({
    store,
    // Actions follow the live selection, never a held one.
    session: live,
    lease: liveLease,
    admitted: admitted && session === live,
    isCurrent,
    actionsCurrent: generationActionsCurrent,
    send,
  });
  const canAct = () => canAccess() && isCurrent() && generationActionsCurrent();
  const retainedPresentationCurrent = () =>
    active && !unavailable && canPresent();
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
    canAct,
    actionBusy: admitted && generation.busy,
    settledForHandoff:
      admitted && !!lease && visible.state !== 'loading' && sameKey,
    canCreate: generation.canCreate,
    create: generation.create,
  };
}
