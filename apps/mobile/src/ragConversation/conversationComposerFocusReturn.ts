import type { ComponentRef } from 'react';
import { AccessibilityInfo, TextInput, type View } from 'react-native';
import type { ComposerInputInstance } from './ConversationComposerInput';

/** Resume the same mounted editor after dismissal, never replace a new responder. */
export function restoreConversationComposerFocus(
  previous: ComposerInputInstance | null,
  current: ComposerInputInstance | null,
  anchor?: ComponentRef<typeof View> | ComposerInputInstance | null,
) {
  if (previous) {
    if (previous === current && !TextInput.State.currentlyFocusedInput())
      previous.focus();
  } else if (anchor) {
    AccessibilityInfo.sendAccessibilityEvent(anchor, 'focus');
  }
}
