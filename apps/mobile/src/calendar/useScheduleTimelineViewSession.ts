import { useLayoutEffect, useState } from 'react';
import { AppState } from 'react-native';
import type {
  ScheduleTimelineSourceLease,
  ScheduleTimelineHostProps,
} from './scheduleTimelineProjection';
import { scheduleTimelineGeometryReady } from './scheduleTimelineGeometry';
import type { ScheduleTimelineProtection } from './useScheduleTimelineProtectedScope';

let nextSessionRevision = 0;
export type ScheduleTimelineViewSession = {
  revision: number;
  current: () => boolean;
  mounted: () => boolean;
};

/** Park the exact mounted viewport through inactivity; action authority still requires active phase. */
export function useScheduleTimelineViewSession(
  active: boolean,
  route: ScheduleTimelineSourceLease | null | undefined,
  insets: Pick<
    ScheduleTimelineHostProps,
    'headerInset' | 'bottomInset' | 'trailingGutter'
  >,
  protection?: ScheduleTimelineProtection | null,
) {
  const activeGeometry =
    active &&
    scheduleTimelineGeometryReady(
      insets.headerInset,
      insets.bottomInset,
      insets.trailingGutter,
    );
  const [entry, setEntry] = useState<{
    route: typeof route;
    session: ScheduleTimelineViewSession;
  } | null>(null);
  useLayoutEffect(() => {
    if (!activeGeometry || route === null) return;
    let current: ScheduleTimelineViewSession | null = null;
    let locked = false;
    const update = () => {
      const permitted = !locked && (route?.current() ?? true);
      if (!permitted) {
        current = null;
        setEntry(null);
      } else if (
        !current &&
        AppState.currentState === 'active' &&
        nextSessionRevision < 2147483647
      ) {
        const session: ScheduleTimelineViewSession = {
          revision: ++nextSessionRevision,
          mounted: () =>
            current === session && !locked && (route?.current() ?? true),
          current: () =>
            session.mounted() && AppState.currentState === 'active',
        };
        current = session;
        setEntry({ route, session });
      }
    };
    const safety = protection?.subscribe(event => {
      if (event.kind !== 'protectedData') return;
      locked = !event.available;
      update();
    });
    const phase = AppState.addEventListener('change', update);
    const signal = route?.subscribe(update);
    update();
    return () => {
      current = null;
      phase.remove();
      signal?.();
      safety?.();
    };
  }, [activeGeometry, route, protection]);
  return activeGeometry && entry?.route === route && entry?.session.mounted()
    ? entry.session
    : null;
}
