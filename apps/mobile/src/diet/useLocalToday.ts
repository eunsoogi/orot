import { useEffect, useState } from 'react';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { localDateKey } from './dietSession';

/** The active timer reaches local midnight (including short and long DST days).
 * After suspension, only an actual local date change invalidates today's content. */
export function useLocalToday() {
  const [today, setToday] = useState(localDateKey);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const reschedule = () => {
      clearTimeout(timer);
      const now = new Date();
      setToday(localDateKey(now));
      const midnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
      );
      timer = setTimeout(
        reschedule,
        Math.max(1, midnight.getTime() - now.getTime()),
      );
    };
    reschedule();
    const subscription = subscribeToAppStateChanges(state => {
      if (state === 'active') reschedule();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, []);
  return today;
}
