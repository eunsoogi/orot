import { useLayoutEffect, useRef } from 'react';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import type {
  createScheduleTimelineAdmission,
  ScheduleTimelineProjection,
  ScheduleTimelineIntent,
  TimelineSheet,
} from './scheduleTimelineProjection';

export type ScheduleTimelineRowReproof = () => Promise<boolean>;

/** A newer tap wins; success from a retired source cannot reach the old sheet. */
export function useScheduleTimelineRowAdmission(
  projection: ScheduleTimelineProjection | null,
  current: () => boolean,
  owner: ReturnType<typeof createScheduleTimelineAdmission>,
  reprove: ScheduleTimelineRowReproof | undefined,
  open: (sheet: TimelineSheet) => void,
) {
  const attempt = useRef(0);
  useLayoutEffect(() => {
    const sub = subscribeToAppStateChanges(phase => {
      if (phase !== 'active') attempt.current += 1;
    });
    return () => {
      attempt.current += 1;
      sub.remove();
    };
  }, []);
  return (kind: 'event' | 'overflow', intent: ScheduleTimelineIntent) => {
    if (
      !projection ||
      !reprove ||
      !current() ||
      !owner.accept(projection, kind, intent)
    )
      return;
    const exact = ++attempt.current;
    Promise.resolve()
      .then(reprove)
      .then(accepted => {
        if (accepted !== true || exact !== attempt.current || !current())
          return;
        const opened = owner.accept(projection, kind, intent);
        if (opened)
          open({ source: projection, opened, rowKey: opened.item?.rowKey });
      })
      .catch(() => undefined);
  };
}
