import { useEffect, type RefObject } from 'react';
import { AppState } from 'react-native';

/** Unknown launch state is handled by the protected reader, not by the route. */
export function deferOverviewRead(deferred: RefObject<number | undefined>) {
  const covered =
    AppState.currentState === 'inactive' ||
    AppState.currentState === 'background';
  if (covered) deferred.current ??= 0;
  return covered;
}

/** A new local calendar day is an actual visible period change, not a resume. */
export function armOverviewMetricDayBoundary(retry: () => void) {
  const now = new Date();
  const midnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
  );
  const timer = setTimeout(retry, Math.max(1, +midnight - +now));
  return () => clearTimeout(timer);
}

/** Re-arm at each attempted read; calendar drift is not a foreground refresh. */
export function useOverviewMetricDayBoundary(
  focused: boolean,
  attempt: number,
  retry: () => void,
) {
  useEffect(
    () => (focused ? armOverviewMetricDayBoundary(retry) : undefined),
    [focused, attempt, retry],
  );
}

/** Hold only the display offset and generation, never any protected data. */
export function captureOverviewForegroundOffset(
  position:
    | {
        capture: (yieldToNewTouch: boolean) => (current: () => boolean) => void;
      }
    | null
    | undefined,
  generation: number,
) {
  if (position) return { generation, restore: position.capture(true) };
}

/** Without a selected workout, the read tail only cleans up its resources.
 * AppState must not treat the already published chart as pending. */
export function settleChartWithoutWorkout(
  activeRead: RefObject<AbortController | undefined>,
  controller: AbortController,
  setHeart: (value: undefined) => void,
) {
  if (activeRead.current === controller) activeRead.current = undefined;
  setHeart(undefined);
}
