import type { ComponentProps } from 'react';
import { Platform } from 'react-native';
import type { CalendarAutoSyncState } from './calendarAutoSync';
import { ScheduleContinuousCalendar } from './ScheduleContinuousCalendar';
import {
  ScheduleNativeTimelineCalendar,
  type ScheduleTimelineCandidate,
} from './ScheduleNativeTimelineCalendar';
import type { CalendarRangeBridge } from './types';
export type { ScheduleTimelineCandidate } from './ScheduleNativeTimelineCalendar';

type Props = ComponentProps<typeof ScheduleContinuousCalendar> & {
  readonly nativeCandidate?: ScheduleTimelineCandidate;
  readonly sync: CalendarAutoSyncState;
};

function hasRange(
  bridge: Partial<CalendarRangeBridge>,
): bridge is CalendarRangeBridge {
  return (
    typeof bridge.listEventsInRange === 'function' &&
    typeof bridge.listScheduleEventsInRange === 'function' &&
    typeof bridge.areScheduleTimelineSourceReceiptsCurrent === 'function' &&
    typeof bridge.addEventStoreListener === 'function'
  );
}

/** Until the native authority ABI is positively supplied, use the exact existing Schedule. */
export function ScheduleTimelineScene({
  nativeCandidate,
  sync,
  ...props
}: Props) {
  if (Platform.OS !== 'ios' || !nativeCandidate || !hasRange(props.rangeBridge))
    return <ScheduleContinuousCalendar {...props} />;
  return (
    <ScheduleNativeTimelineCalendar
      candidate={nativeCandidate}
      sync={sync}
      rangeBridge={props.rangeBridge}
      candidatesLoaded={props.candidatesLoaded}
      linkedAppointment={props.linkedAppointment}
      selectedEvent={props.selectedEvent}
      selectionDisabled={props.selectionDisabled}
      selectEvent={props.selectEvent}
      trailingGutter={props.trailingGutter ?? 0}
      pinnedHeading={props.pinnedHeading}
    />
  );
}
