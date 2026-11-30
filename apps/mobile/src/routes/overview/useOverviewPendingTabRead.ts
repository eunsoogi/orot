import { useIsFocused } from '@react-navigation/native';
import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';
import { overviewMetricWindow } from './metricLoader';
import type { subscribeOverviewHeartImports } from './overviewHeartSourceLifecycle';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { armOverviewMetricDayBoundary } from './overviewForegroundReadPolicy';
import { loadSelectedOverviewSnapshot } from './selectedOverviewSnapshot';
import { useContext, useEffect, useMemo, useRef, type RefObject } from 'react';
import { AppState } from 'react-native';

/** A covered but still mounted root may finish already-dispatched work; opening
 * a different route always ends that read. No hidden root can start a read. */
export function useOverviewPendingTabRead() {
  const routeFocused = useIsFocused();
  const dashboardVisible = useContext(ConversationOverviewVisibility);
  const focused = routeFocused && dashboardVisible;
  const visible = useRef(focused);
  visible.current = focused;
  const pendingRead = useRef(false);
  return {
    focused,
    visible,
    pendingRead,
    readOwner: routeFocused && (focused || pendingRead.current),
  };
}

/** The visible owner retains its established foreground protocol. A covered
 * worker has no presentation recovery; on a real phase change just retire it. */
export function observeOverviewCoveredDeparture(
  visible: RefObject<boolean>,
  controller: AbortController,
  retry: () => void,
) {
  const observation = AppState.addEventListener('change', phase => {
    if (visible.current || phase === 'active' || controller.signal.aborted)
      return;
    controller.abort();
    retry();
  });
  return () => observation.remove();
}

/** The existing retries remain scoped to their exact read and foreground phase. */
export function createScopedOverviewReadRetry(
  current: () => boolean,
  deferred: RefObject<number | undefined>,
  load: (previous: number) => Promise<void>,
  withdraw: () => void,
  fail: () => void,
) {
  const delays = [100, 300] as const;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    pending: () => timer !== undefined,
    cancel: () => clearTimeout(timer),
    discard(previous: number) {
      if (!current()) return;
      const delay = delays[previous];
      if (delay === undefined) {
        fail();
        return;
      }
      withdraw();
      timer = setTimeout(() => {
        timer = undefined;
        if (
          AppState.currentState !== 'inactive' &&
          AppState.currentState !== 'background'
        )
          load(previous + 1).catch(() => undefined);
        else if (current()) deferred.current = previous + 1;
      }, delay);
    },
  };
}

export function useOverviewPresentationInvalidators(
  focused: boolean,
  attempt: number,
  retry: () => void,
  invalidate: () => void,
) {
  useEffect(() => {
    const clear = subscribeLocalDataClear(invalidate);
    const deletion = subscribeLocalSourceDeletion(invalidate);
    return () => {
      clear();
      deletion();
    };
  }, [invalidate]);
  useEffect(
    () => (focused ? armOverviewMetricDayBoundary(retry) : undefined),
    [focused, attempt, retry],
  );
}

export async function loadOverviewCompatibilityProjection(
  open: () => ReturnType<
    typeof import('../../storage/secureDatabase').openLocalAgentMemoryDatabase
  >,
  now: Date,
  signal: AbortSignal,
) {
  return loadSelectedOverviewSnapshot(await open(), now, signal);
}

export function settleOverviewRead(
  refs: Parameters<typeof subscribeOverviewHeartImports>[0]['refs'],
  controller: AbortController,
  hasSnapshot: boolean,
  retry: () => void,
) {
  refs.reads.current--;
  if (
    (hasSnapshot || controller.signal.aborted) &&
    refs.activeRead.current === controller
  )
    refs.activeRead.current = undefined;
  if (refs.reads.current !== 0 || !refs.workoutRefreshPending.current) return;
  refs.workoutRefreshPending.current = false;
  if (refs.workoutFocus.current) {
    if (AppState.currentState === 'active') retry();
    else refs.deferredRead.current ??= 0;
  }
}

export function useOverviewReadRefs(
  activeRead: RefObject<AbortController | undefined>,
) {
  const loadGeneration = useRef(0);
  const reads = useRef(0);
  const workoutRefreshPending = useRef(false);
  const workoutFocus = useRef(false);
  const deferredRead = useRef<number | undefined>(undefined);
  return useMemo(
    () => ({
      workoutFocus,
      workoutRefreshPending,
      reads,
      activeRead,
      loadGeneration,
      deferredRead,
    }),
    [activeRead],
  );
}

/** Day/timezone is part of both published owners. While covered, the normal
 * midnight timer is stopped; never publish a pre-change projection on return. */
export function overviewTabPublicationGate(
  startedAt: Date,
  visible: RefObject<boolean>,
  current: () => boolean,
  withhold: () => void,
  invalidate: () => void,
) {
  const original = overviewMetricWindow(startedAt);
  return () => {
    if (!current()) return false;
    const now = overviewMetricWindow(new Date());
    if (
      now.fromInclusive !== original.fromInclusive ||
      now.timeZone !== original.timeZone
    ) {
      invalidate();
      return false;
    }
    if (!visible.current) {
      withhold();
      return false;
    }
    return true;
  };
}
