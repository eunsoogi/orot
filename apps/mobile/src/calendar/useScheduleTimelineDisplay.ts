import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import {
  projectScheduleTimeline,
  type ScheduleTimelineSourceLease,
  type ScheduleTimelineInput,
  type ScheduleTimelineProjection,
} from './scheduleTimelineProjection';
import type { ScheduleTimelineViewSession } from './useScheduleTimelineViewSession';

const inactive = () => false;
const subscribeNever = () => () => undefined;
const phaseActive = () => AppState.currentState === 'active';
const subscribePhase = (notify: () => void) => {
  const listener = subscribeToAppStateChanges(notify);
  return () => listener.remove();
};

/** Park only the last exact React-committed packet. UIKit independently keeps
 * admitted rows and rejects a pending or stale delivery while not active. */
export function useScheduleTimelineDisplay(
  snapshot: Omit<ScheduleTimelineInput, 'revision'>,
  source: ScheduleTimelineSourceLease | null,
  session: ScheduleTimelineViewSession | null,
) {
  const active = useSyncExternalStore(subscribePhase, phaseActive);
  const next = useRef(0);
  const sourceCurrent = useSyncExternalStore(
    source?.subscribe ?? subscribeNever,
    source?.current ?? inactive,
  );
  const scope = useMemo(
    () => (session && sourceCurrent && source ? { session, source } : null),
    [session, sourceCurrent, source],
  );
  const {
    initialWeek,
    visibleWeek,
    coveredWeeks,
    sourceReceipts,
    focusedDate,
    todayDate,
    items,
    selectedEvent,
    captions: { weekHeightBase, captionHeight, initialDensity, rtl },
  } = snapshot;
  const candidate = useMemo(
    () =>
      scope
        ? projectScheduleTimeline({
            revision: ++next.current,
            initialWeek,
            visibleWeek,
            coveredWeeks,
            sourceReceipts,
            focusedDate,
            todayDate,
            items,
            selectedEvent,
            captions: { weekHeightBase, captionHeight, initialDensity, rtl },
          })
        : null,
    [
      scope,
      initialWeek,
      visibleWeek,
      coveredWeeks,
      sourceReceipts,
      focusedDate,
      todayDate,
      items,
      selectedEvent,
      weekHeightBase,
      captionHeight,
      initialDensity,
      rtl,
    ],
  );
  const parked = useRef<{
    scope: typeof scope;
    projection: ScheduleTimelineProjection | null;
  } | null>(null);
  useLayoutEffect(() => {
    if (!scope) {
      parked.current = null;
    } else if (
      phaseActive() &&
      scope.source.current() &&
      scope.session.current()
    ) {
      parked.current = { scope, projection: candidate };
    }
  }, [scope, candidate, active]);
  return {
    active,
    projection: active
      ? candidate
      : scope && parked.current?.scope === scope
        ? parked.current.projection
        : null,
  };
}
