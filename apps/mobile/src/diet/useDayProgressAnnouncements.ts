import { t } from '../i18n';
import { useEffect, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';

/** Computes the clamped 0-100 progress percentage for day photo classification. */
export function dayClassificationPercent(done: number, total: number): number {
  if (total <= 0 || done <= 0) return 0;
  return Math.min(100, Math.floor((done / total) * 100));
}

/** Speaks how far the classification of a day's photos is. */
export function useDayProgressAnnouncements(
  sending: boolean,
  count: number,
  total: number,
) {
  useProgressAnnouncements(sending, count, total, done =>
    t('diet.day.announcement', {
      percent: dayClassificationPercent(done, total),
      total,
      done,
    }),
  );
}

/**
 * Throttles polite VoiceOver progress announcements to 5-second intervals while
 * work is running, so single steps do not interrupt speech.
 */
export function useProgressAnnouncements(
  running: boolean,
  count: number,
  total: number,
  message: (done: number) => string,
) {
  const latest = useRef(count);
  const describe = useRef(message);
  describe.current = message;
  useEffect(() => {
    latest.current = count;
  }, [count]);
  useEffect(() => {
    if (!running || total <= 0) return;
    let spoken = -1;
    const timer = setInterval(() => {
      const done = latest.current;
      if (done === spoken || done >= total) return;
      spoken = done;
      AccessibilityInfo.announceForAccessibility(describe.current(done));
    }, 5000);
    return () => clearInterval(timer);
  }, [running, total]);
}
