import type { RefObject } from 'react';
import {
  AccessibilityInfo,
  findNodeHandle,
  type HostInstance,
} from 'react-native';

/** Moves VoiceOver to an element that is on screen; nothing happens without one. */
export function moveAccessibilityFocus(
  target?: RefObject<HostInstance | null>,
) {
  const node = target?.current ? findNodeHandle(target.current) : null;
  if (node) AccessibilityInfo.setAccessibilityFocus(node);
}
