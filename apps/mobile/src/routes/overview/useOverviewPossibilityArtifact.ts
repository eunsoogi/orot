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
import { keepReady } from './overviewPossibilityVisible';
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
  // that reaches it, a lost route); `revalidate` keeps it until the new read
  // settles, so a refresh never blanks a valid report (#3172).
  const reread = useCallback(
    (clear: boolean) => {
      retireOperation();
      // Retiring the read retires the shown original's check too; unsettle in
      // the same step so the next render keeps it rather than failing.
      settledLease.current = undefined;
      if (clear) setDisplay({ state: 'loading' });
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
  const modelUnready = Boolean(
    session?.modelSelectionPending || session?.modelSelectionFailed,
  );
  // #3150: a saved report is read and shown whatever the model selection
  // does. A request that is preparing or failed to prepare a model blocks only
  // new requests; it never clears a saved read (or its failure and reload).
  // Without a saved-report lease there is nothing to read, and the selection
  // state is what the card reports.
  const unavailable = Boolean(
    session?.quarantined ||
    session?.restoring ||
    session?.restoreFailed ||
    session?.leaseRefreshRequired ||
    (modelUnready && !leaseId),
  );
  const settledLease = useRef<string | undefined>(undefined);
  const shownSession = useRef<number | undefined>(undefined);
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
  // #3150: the latest saved report can live in any conversation, so hiding
  // or restoring any conversation reads again.
  useEffect(() => subscribeConversationVisibility(revalidate), [revalidate]);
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
    setDisplay(keepReady);
    const read = async () => {
      const database = await openDatabase(owner.signal);
      if (!current() || !isCurrentDatabase(database)) return;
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
        waiting: () => setDisplay(keepReady),
        retire,
        publish: detail => {
          settledLease.current = displayKey;
          // A report whose artifact is unknown follows every deletion.
          track(detail && !shownArtifacts ? undefined : presence, sessionId);
          shownSession.current = detail ? sessionId : undefined;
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
  // The same conversation's shown report stays presentable while it is read
  // again; that read's own result replaces or removes it (#3172).
  const kept = sessionId !== undefined && shownSession.current === sessionId;
  const retainedPresentationCurrent = () =>
    active && !unavailable && (canPresent() || (!sameKey && kept));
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
    // A kept report's original is retired with the read it came from, so its
    // citations wait for the new read instead of ignoring a tap.
    refreshing: visible.state === 'ready' && !sameKey && kept,
    canAct,
    actionBusy: admitted && !modelUnready && generation.busy,
    settledForHandoff:
      admitted &&
      !modelUnready &&
      !!lease &&
      visible.state !== 'loading' &&
      sameKey,
    canCreate: generation.canCreate,
    create: generation.create,
    createBlocked: active ? generation.blocked : undefined,
    recoverCreate: active ? generation.recover : undefined,
    // Only a failed saved read can be read again; a conversation error is
    // recovered through the conversation instead.
    reload: display.state === 'error' ? invalidate : undefined,
  };
}
