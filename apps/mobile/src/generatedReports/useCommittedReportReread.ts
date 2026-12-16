import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { sourceDeletionDetailsInDispatch } from '../storage/localDataClearEvents';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { useEffect, useRef, type RefObject } from 'react';
import { AppState } from 'react-native';
import { subscribeRecentMaterialChanges } from '../storage/agentMemoryVisibilityEvents';
import type { GeneratedReportDetailPresentationState } from './GeneratedReportDetailPresentation';
import type { RefreshSelection } from './refreshOwnedGeneratedReport';
import type { GeneratedReportRow } from './types';
import { reportDatabaseOwner } from './retainedReportTap';

/** A displayed report is not rechecked on every database write. Source
 * deletions and data clears reach it through useRetainedRouteDataAccess. A
 * committed saved-material or memory change, which can cascade into this
 * report, rereads it in place: a removed report becomes unavailable, a kept
 * one stays visible, and a genuine read failure still shows as a failure.
 * A change committed while the detail is covered or backgrounded is kept and
 * reread once on return, so a deleted report never stays visible. Returns the
 * reread for other committed events, such as a source deletion. */
export function useCommittedReportReread({
  row,
  active,
  activeRef,
  started,
  stateRef,
  request,
  canAccess,
  read,
  readRef,
  abort,
  inFlightReread,
}: {
  row: GeneratedReportRow;
  active: boolean;
  activeRef: RefObject<boolean>;
  started: RefObject<boolean>;
  stateRef: RefObject<GeneratedReportDetailPresentationState>;
  request: RefObject<AbortController | null>;
  canAccess: () => boolean;
  read: (refresh?: RefreshSelection) => Promise<void>;
  readRef: RefObject<() => void>;
  abort: () => void;
  inFlightReread: RefObject<AbortController | null>;
}) {
  const pending = useRef(false);
  const locked = useRef(false);
  // A first read cancelled by a committed change; it must be read again.
  const restart = useRef(false);
  const reread = useRef<() => void>(() => {});
  reread.current = () => {
    if (!started.current) return;
    // Lifecycle stays out of data access (#3108), so the foreground check is
    // explicit: nothing is read while the app is in the background.
    if (
      locked.current ||
      !activeRef.current ||
      !canAccess() ||
      AppState.currentState !== 'active'
    ) {
      pending.current = true;
      return;
    }
    pending.current = false;
    if (stateRef.current.status !== 'ready') {
      if (request.current || restart.current) readRef.current();
      restart.current = false;
      return;
    }
    read({
      keepVisible: true,
      verify: async () => true,
      claim: () => {},
    }).catch(() => undefined);
  };
  useEffect(() => {
    // Conversation reports already invalidate on conversation visibility.
    if (row.origin === 'conversation') return;
    return subscribeRecentMaterialChanges(() => reread.current());
  }, [row.origin]);
  useEffect(() => {
    if (
      pending.current &&
      !locked.current &&
      active &&
      canAccess() &&
      AppState.currentState === 'active'
    )
      reread.current();
  });
  useEffect(() => {
    const subscription = subscribeToAppStateChanges(next => {
      if (next === 'active' && pending.current) reread.current();
    });
    // A commit can arrive between loss of file protection and the first
    // phase edge. Coalesce real changes without opening a protected database.
    const stop = createNativeProtectedDataWitness()?.subscribeToLoss(
      () => {
        locked.current = true;
      },
      () => {
        locked.current = false;
        if (pending.current) reread.current();
      },
    );
    return () => {
      subscription.remove();
      stop?.();
    };
  }, []);
  // A read in flight may predate a committed source deletion: cancel it at
  // once, even in the background, so its result is never shown; only the
  // new read waits for return.
  return (retire: () => void) => {
    // Exact deletion receipts are authoritative even while reading is
    // suspended. An unscoped change still needs the ordinary in-place read.
    const removed = sourceDeletionDetailsInDispatch();
    const owner = removed?.databaseOwner && reportDatabaseOwner(row);
    if (owner && owner !== removed?.databaseOwner) return;
    const scoped = removed?.scopedDerivedDeletion;
    const shown = stateRef.current;
    if (
      (row.origin === 'summary' && removed?.summaryIds?.has(row.id)) ||
      (row.origin === 'conversation' &&
        (removed?.artifactIds?.has(row.id) ||
          scoped?.invalidatedArtifactIds?.has(row.id))) ||
      // The catalog row identifies an appointment. Only its displayed
      // questions identify the members of a deleted group. A review edit
      // can name rewritten members too, so let that update refresh in place.
      (row.origin === 'visit' &&
        removed?.catalogRemoval &&
        shown.status === 'ready' &&
        shown.detail.visitQuestions?.some(question =>
          scoped?.visitQuestionIds?.has(question.id),
        ))
    ) {
      pending.current = false;
      restart.current = false;
      retire();
      return;
    }
    inFlightReread.current?.abort();
    if (started.current && stateRef.current.status !== 'ready') {
      if (request.current) restart.current = true;
      abort();
    }
    reread.current();
  };
}
