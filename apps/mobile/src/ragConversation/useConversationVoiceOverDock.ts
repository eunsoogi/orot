import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

/** Dock the composer so UIKit's scroll viewport ends above it while VoiceOver reads. */
export function useConversationVoiceOverDock() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    let acceptsInitialRead = true;
    const subscription = AccessibilityInfo.addEventListener(
      'screenReaderChanged',
      next => {
        acceptsInitialRead = false;
        setEnabled(next);
      },
    );
    // A live setting change may arrive before the initial bridge read completes.
    AccessibilityInfo.isScreenReaderEnabled().then(
      next => {
        if (acceptsInitialRead) setEnabled(next);
      },
      () => {},
    );
    return () => {
      acceptsInitialRead = false;
      subscription.remove();
    };
  }, []);
  return enabled;
}
