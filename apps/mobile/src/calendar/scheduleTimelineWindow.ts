import { AppState } from 'react-native';
import { scheduleWeekDays, SCHEDULE_WEEK_COUNT } from './scheduleWeekLayout';
import { readScheduleReceiptRange } from './readScheduleReceiptRange';
import type { NativeScheduleSource } from './useScheduleTimelineNativeSource';
import type { CalendarRangeBridge } from './types';
import type { ScheduleTimelineSourceLease } from './scheduleTimelineProjection';
import type { ScheduleUpcomingAuthority } from './scheduleUpcomingAuthority';
import { projectScheduleContinuousEvents } from './scheduleContinuousEvents';

const RADIUS = 4;
const CHUNK_DAYS = 28;

function dayAfter(date: string, count: number) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day + count);
}

export function scheduleWindowIntervals(week: number) {
  if (!Number.isInteger(week) || week < 0 || week >= SCHEDULE_WEEK_COUNT)
    return [];
  const first = scheduleWeekDays(Math.max(0, week - RADIUS))[0].dateKey;
  const last = scheduleWeekDays(
    Math.min(SCHEDULE_WEEK_COUNT - 1, week + RADIUS),
  )[6].dateKey;
  const exclusive = dayAfter(last, 1);
  const intervals: { start: string; end: string }[] = [];
  for (let i = 0; dayAfter(first, i) < exclusive; i += CHUNK_DAYS) {
    const from = dayAfter(first, i);
    const to = dayAfter(first, i + CHUNK_DAYS);
    intervals.push({
      start: from.toISOString(),
      end: (to < exclusive ? to : exclusive).toISOString(),
    });
  }
  return intervals;
}

export type ScheduleTimelineWindow = {
  readonly week: number;
  readonly coveredWeeks: readonly [first: number, last: number];
  readonly items: ReturnType<typeof projectScheduleContinuousEvents>;
  readonly source: ScheduleTimelineSourceLease;
  readonly sourceReceipts: readonly string[];
};

/** No fallback to retained upcoming arrays: only this EventKit generation and
 * exactly covered date windows can authorize a projected row. */
export function readScheduleTimelineWindow({
  authority,
  bridge,
  scope,
  nativeSource,
  week,
  linkedAppointment,
  settle,
}: {
  readonly authority: ScheduleUpcomingAuthority;
  readonly bridge: CalendarRangeBridge;
  readonly scope: ScheduleTimelineSourceLease;
  readonly nativeSource: NativeScheduleSource;
  readonly week: number;
  readonly linkedAppointment: Parameters<
    typeof projectScheduleContinuousEvents
  >[2];
  readonly settle: (window: ScheduleTimelineWindow | null) => void;
}) {
  const exact = authority.getSnapshot();
  const canRead = authority.captureRead();
  const intervals = scheduleWindowIntervals(week);
  if (
    AppState.currentState !== 'active' ||
    !exact ||
    !canRead() ||
    !authority.ownsBridge(bridge) ||
    !scope.current() ||
    !nativeSource.current() ||
    intervals.length === 0
  )
    return () => undefined;
  const abort = new AbortController();
  const listeners = new Set<() => void>();
  let reads: Awaited<ReturnType<typeof readScheduleReceiptRange>>[] | null =
    null;
  const baseCurrent = () =>
    !abort.signal.aborted &&
    scope.current() &&
    nativeSource.current() &&
    authority.getSnapshot() === exact;
  const source: ScheduleTimelineSourceLease = {
    current: () =>
      baseCurrent() &&
      reads !== null &&
      reads.every(read => read.snapshot.isCurrent()),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const disposers: (() => void)[] = [];
  const retire = () => {
    if (abort.signal.aborted) return;
    abort.abort();
    reads = null;
    for (const dispose of disposers.splice(0)) dispose();
    for (const listener of listeners) listener();
    settle(null);
  };
  const observe = (dispose: () => void) =>
    abort.signal.aborted ? dispose() : disposers.push(dispose);
  observe(
    authority.subscribe(() => {
      if (!baseCurrent()) retire();
    }),
  );
  observe(
    scope.subscribe(() => {
      if (!baseCurrent()) retire();
    }),
  );
  observe(
    nativeSource.subscribe(() => {
      if (!baseCurrent()) retire();
    }),
  );
  const events = bridge.addEventStoreListener(retire);
  observe(() => events.remove());
  if (!baseCurrent()) retire();
  Promise.all(
    intervals.map(({ start, end }) =>
      readScheduleReceiptRange(bridge, nativeSource, start, end, abort.signal),
    ),
  ).then(result => {
    if (!baseCurrent() || !canRead() || AppState.currentState !== 'active')
      return retire();
    const sourceReceipts = result.map(read => read.receipt);
    if (
      new Set(sourceReceipts.map(receipt => receipt.toLowerCase())).size !==
      result.length
    )
      return retire();
    reads = result;
    if (!source.current()) return retire();
    const items = projectScheduleContinuousEvents(
      result.flatMap(read => read.snapshot.events),
      [],
      linkedAppointment,
    );
    // Persisted visit replicas remain recognizable, but candidate taps still
    // use the live exact occurrence from the covered range.
    if (!source.current()) return retire();
    settle({
      week,
      coveredWeeks: [
        Math.max(0, week - RADIUS),
        Math.min(SCHEDULE_WEEK_COUNT - 1, week + RADIUS),
      ],
      items,
      sourceReceipts,
      source,
    });
  }, retire);
  return retire;
}
