import { useEffect, useMemo, useState } from 'react';
import { scheduleWeekDays } from './scheduleWeekLayout';
import type { CalendarQueryWindow } from './calendarMonth';
import type {
  CalendarAccessState,
  CalendarEvent,
  CalendarRangeBridge,
} from './types';

const EMPTY: CalendarEvent[] = [];

/** Native reads are month-bounded, local only, and restricted to the viewport neighborhood. */
export function useScheduleVisibleEvents(
  bridge: Partial<CalendarRangeBridge>,
  access: CalendarAccessState | null,
  week: number,
  coverage: CalendarQueryWindow | null,
) {
  const dateKey = scheduleWeekDays(week)[3].dateKey;
  const [scope, setScope] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    access: typeof access;
    scope: number;
    events: CalendarEvent[];
  } | null>(null);
  const coverageStart = coverage?.startDay;
  const coverageEnd = coverage?.endDay;
  const [year, month] = dateKey.split('-').map(Number);
  const windows = useMemo(
    () =>
      [-1, 0, 1].map(delta => {
        const first = new Date(year, month + delta - 1, 1);
        const end = new Date(year, month + delta, 1);
        const startKey = localDate(first);
        const endKey = localDate(end);
        return {
          from: first.toISOString(),
          to: end.toISOString(),
          needed:
            !coverageStart ||
            !coverageEnd ||
            startKey < coverageStart ||
            endKey > coverageEnd,
        };
      }),
    [coverageStart, coverageEnd, year, month],
  );
  useEffect(() => {
    const listener = bridge.addEventStoreListener?.(() => setScope(s => s + 1));
    return () => listener?.remove();
  }, [bridge]);
  useEffect(() => {
    if (access !== 'fullAccess' || !bridge.listEventsInRange) return;
    let current = true;
    const timer = setTimeout(() => {
      Promise.all(
        windows
          .filter(w => w.needed)
          .map(async w => {
            try {
              const result = await bridge.listEventsInRange!(w.from, w.to);
              return result.access === 'fullAccess' ? result.events : [];
            } catch {
              return [];
            }
          }),
      ).then(events => {
        if (current) setSnapshot({ access, scope, events: events.flat() });
      });
    }, 120);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [access, bridge, scope, windows]);
  return snapshot?.access === access &&
    snapshot.scope === scope &&
    access === 'fullAccess'
    ? snapshot.events
    : EMPTY;
}

function localDate(date: Date) {
  return [
    String(date.getFullYear()),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}
