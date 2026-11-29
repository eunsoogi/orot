import type { CalendarBridge } from './types';

type Result = Awaited<
  ReturnType<NonNullable<CalendarBridge['listUpcomingEvents']>>
>;

/** Withheld and newly admitted owners are distinct even when the event bytes and wall clock match. */
export function createScheduleUpcomingAuthority(bridge: CalendarBridge) {
  let current: { readonly intent: number } | null = null;
  const listeners = new Set<() => void>();
  const publish = (value: typeof current) => {
    current = value;
    for (const listener of listeners) listener();
  };
  return {
    getSnapshot: () => current,
    ownsBridge: (candidate: unknown) => bridge === candidate,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    invalidate() {
      if (current) publish(null);
    },
    admit(intent: number, result: Result) {
      if (result.access === 'fullAccess') publish({ intent });
    },
  };
}

export type ScheduleUpcomingAuthority = Pick<
  ReturnType<typeof createScheduleUpcomingAuthority>,
  'getSnapshot' | 'subscribe' | 'ownsBridge'
>;
