import { useEffect, useRef } from 'react';
import { AccessibilityInfo, type HostInstance } from 'react-native';

/**
 * Moves VoiceOver to the element holding the returned ref whenever `key` changes to a
 * value, such as the id of the record a screen has just shown. No key, no focus move.
 */
export function useAccessibilityFocus<T extends HostInstance>(
  key: string | null | undefined,
) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (key && ref.current)
      AccessibilityInfo.sendAccessibilityEvent(ref.current, 'focus');
  }, [key]);
  return ref;
}
