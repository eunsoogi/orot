import { t } from '../i18n';
import { useEffect, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';

/** Computes the clamped 0-100 progress percentage for day photo classification. */
export function dayClassificationPercent(done: number, total: number): number {
  if (total <= 0 || done <= 0) return 0;
  return Math.min(100, Math.floor((done / total) * 100));
}

/**
 * Throttles polite VoiceOver progress announcements to 5-second intervals while
 * day-photo classification is actively running so percentage ticks do not interrupt speech.
 */
export function useDayProgressAnnouncements(
  sending: boolean,
  count: number,
  total: number,
) {
  const latest = useRef(count);
  useEffect(() => {
    latest.current = count;
  }, [count]);
  useEffect(() => {
    if (!sending || total <= 0) return;
    let spoken = -1;
    const timer = setInterval(() => {
      const done = latest.current;
      if (done === spoken || done >= total) return;
      spoken = done;
      AccessibilityInfo.announceForAccessibility(
        t('diet.day.announcement', {
          percent: dayClassificationPercent(done, total),
          total,
          done,
        }),
      );
    }, 5000);
    return () => clearInterval(timer);
  }, [sending, total]);
}
