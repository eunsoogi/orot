import type { CalendarBridge } from './types';

type Result = Awaited<
  ReturnType<NonNullable<CalendarBridge['listUpcomingEvents']>>
>;

/** Withheld and newly admitted owners are distinct even when the event bytes and wall clock match. */
export function createScheduleUpcomingAuthority(bridge: CalendarBridge) {
  let current: { readonly intent: number } | null = null;
  let readGeneration = 0;
  let readable = false;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const setReadable = (next: boolean) => {
    if (next === readable) return;
    readGeneration++;
    readable = next;
    notify();
  };
  return {
    getSnapshot: () => current,
    canRead: () => readable,
    captureRead() {
      const generation = readGeneration;
      return () => readable && generation === readGeneration;
    },
    pauseRead: () => setReadable(false),
    resumeRead: () => setReadable(current !== null),
    ownsBridge: (candidate: unknown) => bridge === candidate,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    invalidate() {
      const hadOwner = current !== null;
      current = null;
      if (readable) setReadable(false);
      else if (hadOwner) notify();
    },
    admit(intent: number, result: Result) {
      if (result.access !== 'fullAccess') return;
      current = { intent };
      if (readable) {
        readGeneration++;
        notify();
      } else setReadable(true);
    },
  };
}

export type ScheduleUpcomingAuthority = Pick<
  ReturnType<typeof createScheduleUpcomingAuthority>,
  | 'getSnapshot'
  | 'subscribe'
  | 'ownsBridge'
  | 'canRead'
  | 'captureRead'
  | 'invalidate'
>;
