import { useEffect, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';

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
    if (!sending) return;
    let spoken = -1;
    const timer = setInterval(() => {
      const done = latest.current;
      if (done === spoken || done >= total) return;
      spoken = done;
      AccessibilityInfo.announceForAccessibility(
        `사진 분류 중, ${total}장 중 ${done}장 완료`,
      );
    }, 5000);
    return () => clearInterval(timer);
  }, [sending, total]);
}
