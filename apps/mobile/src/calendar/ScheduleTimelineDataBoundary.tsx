import type { ScheduleTimelineSourceLease } from './scheduleTimelineProjection';
import { useState, type ComponentProps } from 'react';
import type { NativeScheduleSource } from './useScheduleTimelineNativeSource';
import type { Appointment } from '@orot/storage';
import type { CalendarAutoSyncState } from './calendarAutoSync';
import type { CalendarRangeBridge } from './types';
import { ScheduleTimelineBridge } from './ScheduleTimelineBridge';
import { useScheduleTimelineWindow } from './useScheduleTimelineWindow';

type Timeline = ComponentProps<typeof ScheduleTimelineBridge>;
type Props = Omit<
  Timeline,
  'source' | 'snapshot' | 'onNativeSource' | 'reproveRows'
> & {
  readonly sync: CalendarAutoSyncState;
  readonly rangeBridge: CalendarRangeBridge;
  readonly routeScope: ScheduleTimelineSourceLease | null;
  readonly linkedAppointment: Appointment | null;
  readonly snapshot: Omit<
    Timeline['snapshot'],
    'items' | 'coveredWeeks' | 'sourceReceipts'
  >;
};
const EMPTY = [] as const;

/** Closed opt-in application composition: selects only jointly owned coverage.
 * The normal React Schedule continues to use its existing route until this host is approved. */
export function ScheduleTimelineDataBoundary({
  sync,
  rangeBridge,
  routeScope,
  linkedAppointment,
  snapshot,
  ...rest
}: Props) {
  const [nativeSource, setNativeSource] = useState<NativeScheduleSource>();
  // The route's own ownership is the source lease; no protection sample.
  const scope = rest.active ? routeScope : null;
  const window = useScheduleTimelineWindow({
    authority: sync.timelineAuthority,
    bridge: rangeBridge,
    scope: scope ?? undefined,
    nativeSource,
    week: snapshot.visibleWeek,
    linkedAppointment,
  });
  async function reproveRows() {
    const admitted = sync.timelineAuthority?.captureRead();
    if (
      !admitted?.() ||
      !nativeSource?.current() ||
      !window?.source.current() ||
      !rangeBridge.areScheduleTimelineSourceReceiptsCurrent
    )
      return false;
    const authority = sync.timelineAuthority;
    // The painted generation: replaced only by a new admitted read or a
    // withdrawal, not by a routine inactive/return pause of the read token.
    const painted = authority?.getSnapshot() ?? null;
    const source = window.source;
    const owner = nativeSource;
    const verdict = await rangeBridge.areScheduleTimelineSourceReceiptsCurrent(
      owner.value,
      [...window.sourceReceipts],
    );
    // A tap that finds Calendar access revoked withdraws the shown rows, the
    // same as a store-change reread that reports denial. Only the painted
    // generation the tap checked is withdrawn: rows from a newer read admitted
    // while the reply was pending stay. Stale receipts only refuse the sheet.
    if (verdict === 'denied') {
      if (
        painted !== null &&
        authority?.getSnapshot() === painted &&
        source.current() &&
        owner.current()
      )
        authority.invalidate();
      return false;
    }
    return (
      verdict === true &&
      admitted() &&
      window.source.current() &&
      nativeSource.current()
    );
  }
  return (
    <ScheduleTimelineBridge
      {...rest}
      routeScope={routeScope}
      onNativeSource={setNativeSource}
      reproveRows={reproveRows}
      source={window?.source ?? null}
      snapshot={{
        ...snapshot,
        coveredWeeks: window?.coveredWeeks,
        sourceReceipts: window?.sourceReceipts,
        items: window?.items ?? EMPTY,
      }}
    />
  );
}
