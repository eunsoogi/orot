import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import { AccessibilityInfo, type Text } from 'react-native';

/** A pressed re-read button disappears with the failure it offered to fix,
 * which leaves VoiceOver with nothing to stay on. `after` wraps a re-read so
 * that a read it really started moves focus to `target`, a heading that stays
 * on screen. An ignored tap (`false`) keeps the button and its focus. */
export function useOverviewRetryFocus() {
  const target = useRef<ComponentRef<typeof Text>>(null);
  const [request, setRequest] = useState(0);
  useEffect(() => {
    if (request === 0) return;
    if (target.current)
      AccessibilityInfo.sendAccessibilityEvent(target.current, 'focus');
  }, [request]);
  const after = useCallback(
    (retry: () => boolean | void) => () => {
      const started = retry() !== false;
      if (started) setRequest(value => value + 1);
      return started;
    },
    [],
  );
  return { target, after };
}
