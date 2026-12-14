import { useCallback, useEffect, useRef } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import type { DietNoticeContent } from './DietNotice';

function announceOnIOS(message: string) {
  if (Platform.OS !== 'ios') return false;
  try {
    AccessibilityInfo.announceForAccessibility(message);
    return true;
  } catch {
    // An inaccessible announcement port must not interrupt export or replace its notice.
    return false;
  }
}

/** A delivered result is one notice even when the screen renders or visits it again. */
export function useAnnounceDietExportNotice() {
  const announced = useRef(new WeakSet<DietNoticeContent>());
  return useCallback((notice: DietNoticeContent | null) => {
    if (!notice || announced.current.has(notice)) return false;
    announced.current.add(notice);
    return announceOnIOS(notice.message);
  }, []);
}

/** The existing delayed progress banner announces only once per mounted presentation. */
export function useAnnounceDietExportProgress(message: string) {
  const announced = useRef(false);
  useEffect(() => {
    if (announced.current) return;
    announced.current = true;
    announceOnIOS(message);
  }, [message]);
}

/** Queue the selection-end copy only when an iOS outcome was just announced. */
export function announceDietExportSelectionEnd(
  message: string,
  queueAfterNotice: boolean,
) {
  if (Platform.OS === 'ios' && queueAfterNotice) {
    AccessibilityInfo.announceForAccessibilityWithOptions(message, {
      queue: true,
    });
  } else {
    AccessibilityInfo.announceForAccessibility(message);
  }
}
