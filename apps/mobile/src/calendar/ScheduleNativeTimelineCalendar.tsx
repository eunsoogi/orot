import type { ScheduleTimelineSourceLease } from './scheduleTimelineProjection';
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from 'react';
import {
  I18nManager,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import type { Appointment } from '@orot/storage';
import {
  navigationPhysicalRightLayout,
  useNavigationEdgeVerticalScroll,
} from '../navigation/navigationEdgeScroll';
import { useNavigationRightScrollEdge } from '../navigation/navigationScrollEdge';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import type { CalendarAutoSyncState } from './calendarAutoSync';
import {
  SchedulePinnedMaterial,
  useSchedulePinnedViewport,
} from './SchedulePinnedMaterial';
import { ScheduleTimelineDataBoundary } from './ScheduleTimelineDataBoundary';
import type { ScheduleTimelineHostProps } from './ScheduleTimelineBridge';
import type { ScheduleTimelineProtection } from './useScheduleTimelineProtectedScope';
import {
  SCHEDULE_WEEK_COUNT,
  scheduleTodayKey,
  scheduleVisibleWeekMonth,
  scheduleWeekHeight,
  scheduleWeekIndex,
} from './scheduleWeekLayout';
import type { CalendarEvent, CalendarRangeBridge } from './types';
import { eventFromAppointment } from './calendarMonthEvents';
import { calendarEventDayRange } from './calendarMonth';

export type ScheduleTimelineCandidate = {
  readonly Host: ComponentType<ScheduleTimelineHostProps>;
  readonly routeScope: ScheduleTimelineSourceLease;
  readonly protection?: ScheduleTimelineProtection;
};
type Props = {
  readonly candidate: ScheduleTimelineCandidate;
  readonly sync: CalendarAutoSyncState;
  readonly rangeBridge: CalendarRangeBridge;
  readonly candidatesLoaded: boolean;
  readonly linkedAppointment: Appointment | null;
  readonly selectedEvent: CalendarEvent | null;
  readonly selectionDisabled: boolean;
  readonly selectEvent: (event: CalendarEvent) => void;
  readonly trailingGutter: number;
  readonly pinnedHeading: ReactNode;
};
const empty = () => null;
const idle = () => () => undefined;
const forwardCoverage = (week: number) =>
  Math.min(SCHEDULE_WEEK_COUNT - 1, week + 3);

/** React replaces only the scroll surface. The shell, stock overlay and Save never move into native. */
export function ScheduleNativeTimelineCalendar(props: Props) {
  const geometry = useSchedulePinnedViewport();
  const { fontScale } = useWindowDimensions();
  const { paddingBottom } = useNavigationContentInset();
  const edge = useNavigationEdgeVerticalScroll();
  const { right } = useNavigationRightScrollEdge();
  const gutter = edge.scrollViewStyle ? right + props.trailingGutter : 0;
  const today = scheduleTodayKey();
  const [entry, setEntry] = useState(() => scheduleWeekIndex(today));
  const [topWeek, setTopWeek] = useState(entry);
  const [dataWeek, setDataWeek] = useState(() => forwardCoverage(entry));
  const [focusedDate, focus] = useState(today);
  const touched = useRef(false);
  const placed = useRef(false);
  const authority = props.sync.timelineAuthority;
  const generation = useSyncExternalStore(
    authority?.subscribe ?? idle,
    authority?.getSnapshot ?? empty,
  );
  useEffect(() => {
    if (
      touched.current ||
      placed.current ||
      !props.candidatesLoaded ||
      !generation ||
      !authority?.getSnapshot()
    )
      return;
    placed.current = true;
    const first =
      eventFromAppointment(props.linkedAppointment) ?? props.sync.events[0];
    if (!first) return;
    // An optional initial placement is just a prop; UIKit itself rejects it after first touch.
    const firstDate = eventStartDateKey(first);
    if (!firstDate) return;
    setEntry(scheduleWeekIndex(firstDate));
    focus(firstDate);
  }, [
    authority,
    generation,
    props.candidatesLoaded,
    props.linkedAppointment,
    props.sync.events,
  ]);
  return (
    <View style={styles.fill} testID="schedule-native-timeline-calendar">
      <SchedulePinnedMaterial
        heading={props.pinnedHeading}
        visible={scheduleVisibleWeekMonth(topWeek)}
        onLayout={geometry.onHeaderLayout}
      />
      <View
        style={[
          styles.fill,
          gutter > 0 &&
            navigationPhysicalRightLayout(gutter, gutter).scrollViewStyle,
        ]}
      >
        <ScheduleTimelineDataBoundary
          Host={props.candidate.Host}
          protection={props.candidate.protection}
          routeScope={props.candidate.routeScope}
          active
          sync={props.sync}
          rangeBridge={props.rangeBridge}
          linkedAppointment={props.linkedAppointment}
          snapshot={{
            initialWeek: entry,
            visibleWeek: dataWeek,
            focusedDate,
            todayDate: today,
            selectedEvent: props.selectedEvent,
            captions: {
              weekHeightBase: scheduleWeekHeight(0, fontScale),
              captionHeight: Math.ceil(44 * Math.max(1, fontScale)),
              initialDensity: 0,
              rtl: I18nManager.isRTL,
            },
          }}
          headerInset={geometry.headerHeight}
          bottomInset={paddingBottom ?? 0}
          trailingGutter={gutter}
          selectionDisabled={props.selectionDisabled}
          onInteraction={() => {
            touched.current = true;
          }}
          onFocus={focus}
          onSettled={week => {
            setTopWeek(week);
            const next = forwardCoverage(week);
            setDataWeek(previous =>
              Math.abs(next - previous) >= 2 ? next : previous,
            );
          }}
          onSelect={props.selectEvent}
        />
      </View>
    </View>
  );
}

function eventStartDateKey(event: CalendarEvent) {
  return calendarEventDayRange(event)?.startDay;
}

const styles = StyleSheet.create({ fill: { flex: 1, minHeight: 0 } });
