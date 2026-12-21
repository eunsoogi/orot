import { useEffect, useRef, type ComponentRef } from 'react';
import { AccessibilityInfo, findNodeHandle, type Text } from 'react-native';

/** Moves VoiceOver to a step's title when the step appears or its focus key changes. */
export function useOnboardingHeaderFocus(focusKey: string | number = 0) {
  const ref = useRef<ComponentRef<typeof Text>>(null);
  useEffect(() => {
    const node = ref.current ? findNodeHandle(ref.current) : null;
    if (node) AccessibilityInfo.setAccessibilityFocus(node);
  }, [focusKey]);
  return ref;
}
