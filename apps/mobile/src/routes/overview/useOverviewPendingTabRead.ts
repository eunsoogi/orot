import { useIsFocused } from '@react-navigation/native';
import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';
import { subscribeOverviewWidgetSelection } from './overviewWidgetSelectionEvents';
import { overviewMetricWindow } from './overviewMetricWindow';
import type { subscribeOverviewHeartImports } from './overviewHeartSourceLifecycle';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { armOverviewMetricDayBoundary } from './overviewForegroundReadPolicy';
import { loadSelectedOverviewSnapshot } from './selectedOverviewSnapshot';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type RefObject,
} from 'react';
import { StartupOverviewContext } from './startupOverviewHandoff';
import { AppState } from 'react-native';

/** A mounted root may keep its settled snapshot behind a tab or child route.
 * Opening a child retires pending work. A hidden root cannot start a read. */
export function useOverviewPendingTabRead() {
  const routeFocused = useIsFocused();
  const dashboardVisible = useContext(ConversationOverviewVisibility);
  const focused = routeFocused && dashboardVisible;
  const visible = useRef(focused);
  visible.current = focused;
  // A complete display can keep its owner through sibling navigation.
  const tabRead = useRef<'pending' | (() => boolean) | null>(null);
  const startup = useContext(StartupOverviewContext);
  const pendingLoan = useRef<AbortController | undefined>(undefined);
  const reborrow = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    // A speculative startup loan must not survive a winning explicit entry.
    // A canonical chart or workout is owned separately and may stay parked.
    if (!visible.current) {
      pendingLoan.current?.abort();
      reborrow.current?.abort();
    }
    // A date/zone change that happened while covered is a real source change.
    if (focused && typeof tabRead.current === 'function') tabRead.current();
  }, [focused]);
  const claimStartup = useCallback(
    (
      controller: AbortController,
      current: () => boolean,
      retry: () => void,
    ) => {
      const reborrowScope = (selectionCurrent: () => boolean) => {
        const eligible = () => visible.current && selectionCurrent();
        if (!eligible()) return;
        // Bind to the currently visible attempt, not an earlier tab lifetime.
        reborrow.current?.abort();
        const recovery = (reborrow.current = new AbortController());
        return {
          signal: recovery.signal,
          current: eligible,
          release: () => {
            if (reborrow.current === recovery) reborrow.current = undefined;
          },
        };
      };
      const loan = startup?.take(controller.signal, current, retry);
      if (!loan) return { reborrowScope, warm: undefined };
      pendingLoan.current = controller;
      const release = () => {
        controller.signal.removeEventListener('abort', release);
        if (pendingLoan.current === controller) pendingLoan.current = undefined;
      };
      controller.signal.addEventListener('abort', release, { once: true });
      return {
        reborrowScope,
        warm: {
          ...loan,
          async publish(publish: Parameters<typeof loan.publish>[0]) {
            try {
              return await loan.publish((...args) => {
                // The consumer may synchronously adopt and start chart/workout work.
                release();
                publish(...args);
              });
            } finally {
              release();
            }
          },
        },
      };
    },
    [startup],
  );
  return {
    focused,
    visible,
    tabRead,
    claimStartup,
    readOwner:
      typeof tabRead.current === 'function' ||
      (routeFocused && (focused || tabRead.current === 'pending')),
  };
}
/** Scope retries to their exact read and foreground phase. */
export function createScopedOverviewReadRetry(
  current: () => boolean,
  deferred: RefObject<number | undefined>,
  load: (previous: number) => Promise<void>,
  withdraw: () => void | Promise<void>,
  fail: () => void,
) {
  const delays = [100, 300] as const;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    pending: () => timer !== undefined,
    cancel: () => clearTimeout(timer),
    async discard(previous: number) {
      if (!current()) return;
      const delay = delays[previous];
      if (delay === undefined) {
        fail();
        return;
      }
      await withdraw();
      if (!current()) return;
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
    const selection = subscribeOverviewWidgetSelection(retry, focused);
    return () => {
      clear();
      deletion();
      selection();
    };
  }, [focused, invalidate, retry]);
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
  retry: (cause?: 'committed') => void,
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
    if (AppState.currentState === 'active') retry('committed');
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

/** A covered worker ends on phase loss without running visible recovery. */
export function retireCoveredOverviewRead(
  phase: string,
  controller: AbortController | undefined,
  retry: () => void,
) {
  if (phase !== 'active' && controller && !controller.signal.aborted) {
    controller.abort();
    retry();
  }
}
