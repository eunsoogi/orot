import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import { AccessibilityInfo, type Text } from 'react-native';

/** A started workout row re-read. Until its result arrives the row reads
 * again (`pending`) instead of keeping its old failure and button. A refused
 * result is one shared constant, so the result is known by its read (`read`,
 * the heart snapshot) or by the section read settling after it went out. */
export function useOverviewWorkoutRetry(read: unknown, reading: boolean) {
  const panelTitle = useRef<ComponentRef<typeof Text>>(null);
  const [retried, setRetried] = useState<{
    readonly read: unknown;
    readonly sent: boolean;
  }>();
  // The section read went out after the tap; derived during render.
  if (retried && !retried.sent && reading)
    setRetried({ read: retried.read, sent: true });
  const pending =
    retried !== undefined &&
    retried.read === read &&
    !(retried.sent && !reading);
  // At most once per started re-read; a later fold is not this re-read's.
  const refocus = useRef(false);
  const started = useCallback(() => {
    refocus.current = true;
    setRetried({ read, sent: reading });
  }, [read, reading]);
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
