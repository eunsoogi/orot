import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import { AccessibilityInfo, type Text } from 'react-native';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';

/** A started workout row re-read. Until a new workout result arrives the row
 * reads again (`pending`) instead of keeping its old failure and button. */
export function useOverviewWorkoutRetry(
  workout: WorkoutPeriodResult | undefined,
) {
  const panelTitle = useRef<ComponentRef<typeof Text>>(null);
  const [retried, setRetried] = useState<{
    readonly workout?: WorkoutPeriodResult;
  }>();
  const pending = retried !== undefined && retried.workout === workout;
  // At most once per started re-read; a later fold is not this re-read's.
  const refocus = useRef(false);
  const started = useCallback(() => {
    refocus.current = true;
    setRetried({ workout });
  }, [workout]);
  // `retried` changes on every started re-read, even one settled at once.
  return { panelTitle, pending, refocus, retried, started };
}

/** Focus moved to the row title on the re-read. If that re-read folds the
 * panel, the title is gone, so focus moves once more to the panel title,
 * which stays on screen. */
export function useOverviewFoldFocus(
  retry: ReturnType<typeof useOverviewWorkoutRetry>,
  collapsed: boolean,
) {
  const { panelTitle, pending, refocus, retried } = retry;
  useEffect(() => {
    if (!refocus.current) return;
    if (collapsed) {
      refocus.current = false;
      if (panelTitle.current)
        AccessibilityInfo.sendAccessibilityEvent(panelTitle.current, 'focus');
    } else if (!pending) refocus.current = false;
  }, [collapsed, pending, panelTitle, refocus, retried]);
}
