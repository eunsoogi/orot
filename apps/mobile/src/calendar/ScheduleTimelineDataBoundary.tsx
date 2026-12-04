import type { ScheduleTimelineSourceLease } from './scheduleTimelineProjection';
import { useMemo, useState, type ComponentProps } from 'react';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import type { NativeScheduleSource } from './useScheduleTimelineNativeSource';
import type { Appointment } from '@orot/storage';
import type { CalendarAutoSyncState } from './calendarAutoSync';
import type { CalendarRangeBridge } from './types';
import { ScheduleTimelineBridge } from './ScheduleTimelineBridge';
import { useScheduleTimelineWindow } from './useScheduleTimelineWindow';
import {
  useScheduleTimelineProtectedScope,
  type ScheduleTimelineProtection,
} from './useScheduleTimelineProtectedScope';

type Timeline = ComponentProps<typeof ScheduleTimelineBridge>;
type Props = Omit<
  Timeline,
  'source' | 'snapshot' | 'onNativeSource' | 'reproveRows' | 'protection'
> & {
  readonly sync: CalendarAutoSyncState;
  readonly rangeBridge: CalendarRangeBridge;
  readonly protection?: ScheduleTimelineProtection;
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
  protection,
  linkedAppointment,
  snapshot,
  ...rest
}: Props) {
  const [nativeSource, setNativeSource] = useState<NativeScheduleSource>();
  const protectionPort = useMemo(
    () => protection ?? conversationExecutionNative(),
    [protection],
  );
  const scope = useScheduleTimelineProtectedScope(
    rest.active ? routeScope : null,
    protectionPort,
  );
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
    return (
      (await rangeBridge.areScheduleTimelineSourceReceiptsCurrent(
        nativeSource.value,
        [...window.sourceReceipts],
      )) === true &&
      admitted() &&
      window.source.current() &&
      nativeSource.current()
    );
  }
  return (
    <ScheduleTimelineBridge
      {...rest}
      routeScope={routeScope}
      protection={protectionPort}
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
