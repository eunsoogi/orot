import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  StyleSheet,
  View,
  VirtualizedList,
  useWindowDimensions,
} from 'react-native';
import type { Appointment } from '@orot/storage';
import {
  navigationPhysicalRightLayout,
  useNavigationEdgeVerticalScroll,
} from '../navigation/navigationEdgeScroll';
import { useNavigationRightScrollEdge } from '../navigation/navigationScrollEdge';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { ScheduleContinuousWeek } from './ScheduleCalendarRows';
import {
  SchedulePinnedMaterial,
  useSchedulePinnedViewport,
} from './SchedulePinnedMaterial';
import { useScheduleContinuousPosition } from './useScheduleContinuousPosition';
import { useScheduleVisibleEvents } from './useScheduleVisibleEvents';
import type { CalendarQueryWindow } from './calendarMonth';
import { projectScheduleContinuousEvents } from './scheduleContinuousEvents';
import type {
  CalendarAccessState,
  CalendarEvent,
  CalendarRangeBridge,
} from './types';
import {
  SCHEDULE_WEEK_COUNT,
  scheduleWeekAtOffset,
  scheduleWeekIndex,
  scheduleWeekMonth,
  scheduleTodayKey,
  scheduleVisibleWeekMonth,
  scheduleWeekOffset,
} from './scheduleWeekLayout';
interface Props {
  readonly access: CalendarAccessState | null;
  readonly candidatesLoaded: boolean;
  readonly events: readonly CalendarEvent[];
  readonly linkedAppointment: Appointment | null;
  readonly selectedEvent: CalendarEvent | null;
  readonly selectionDisabled: boolean;
  readonly selectEvent: (event: CalendarEvent) => void;
  readonly rangeBridge: Partial<CalendarRangeBridge>;
  readonly coverage: CalendarQueryWindow | null;
  readonly trailingGutter?: number;
  readonly pinnedHeading?: ReactNode;
}

const getItem = (_data: number, index: number) => index;
const getItemCount = () => SCHEDULE_WEEK_COUNT;
const keyExtractor = (index: number) => String(index);
/** One virtualized week sequence, so months share a scroll owner and weekdays never move. */
export function ScheduleContinuousCalendar({
  access,
  candidatesLoaded,
  events,
  linkedAppointment,
  selectedEvent,
  selectionDisabled,
  selectEvent,
  rangeBridge,
  coverage,
  trailingGutter = 0,
  pinnedHeading,
}: Props) {
  const { paddingBottom } = useNavigationContentInset();
  const edge = useNavigationEdgeVerticalScroll();
  const { right } = useNavigationRightScrollEdge();
  // Lend the rail and route gutter to the scroll thumb, not to the seven columns.
  const outerLane = edge.scrollViewStyle
    ? navigationPhysicalRightLayout(
        right + trailingGutter,
        right + trailingGutter,
      )
    : undefined;
  const today = scheduleTodayKey();
  const { fontScale, width } = useWindowDimensions();
  const caption = Math.ceil(44 * Math.max(1, fontScale));
  const initial = useRef(scheduleWeekIndex(today)).current;
  const geometry = useSchedulePinnedViewport();
  const [focusedDate, setFocusedDate] = useState(today);
  const {
    list,
    nativeOffset,
    offset,
    entryPositionSettled,
    keepViewport,
    visibleWeek,
    setVisibleWeek,
    nativeAnchor,
    scroll,
    density,
    height,
    pinching,
    isPinching,
    responders,
    nativeCommit,
    confirmCommit,
    observeOffset,
    retireCommit,
  } = useScheduleContinuousPosition(
    initial,
    fontScale,
    caption,
    geometry.viewportTop,
  );
  const ranged = useScheduleVisibleEvents(
    rangeBridge,
    access,
    visibleWeek,
    coverage,
  );
  const items = useMemo(
    () => projectScheduleContinuousEvents(ranged, events, linkedAppointment),
    [events, linkedAppointment, ranged],
  );
  const eventsForDay = useCallback(
    (day: string) =>
      items.filter(item => item.startDay <= day && item.endDay >= day),
    [items],
  );
  const getItemLayout = useCallback(
    (_data: unknown, index: number) => ({
      index,
      length: height + (scheduleWeekMonth(index) ? caption : 0),
      offset:
        geometry.headerHeight + scheduleWeekOffset(index, height, caption),
    }),
    [geometry.headerHeight, height, caption],
  );

  useEffect(() => {
    // A late candidate may set the starting month only before user interaction.
    if (entryPositionSettled.current || !candidatesLoaded) return;
    entryPositionSettled.current = true;
    const first = items.find(item => item.isNextVisit) ?? items[0];
    if (!first) return;
    const index = scheduleWeekIndex(first.startDay);
    setFocusedDate(first.startDay);
    setVisibleWeek(index);
    scroll(scheduleWeekOffset(index, height, caption));
  }, [
    candidatesLoaded,
    items,
    caption,
    height,
    scroll,
    entryPositionSettled,
    setVisibleWeek,
  ]);
  return (
    <View style={styles.fill} testID="schedule-continuous-calendar">
      <SchedulePinnedMaterial
        heading={pinnedHeading}
        visible={scheduleVisibleWeekMonth(visibleWeek)}
        onLayout={geometry.onHeaderLayout}
      />
      <View
        ref={geometry.viewport}
        collapsable={false}
        style={styles.fill}
        testID="schedule-week-viewport"
        onLayout={geometry.onViewportLayout}
        {...responders}
        onTouchStart={keepViewport}
      >
        <VirtualizedList
          ref={list}
          testID="calendar-screen"
          data={SCHEDULE_WEEK_COUNT}
          getItem={getItem}
          getItemCount={getItemCount}
          keyExtractor={keyExtractor}
          getItemLayout={getItemLayout}
          initialScrollIndex={initial}
          contentOffset={nativeOffset.position}
          windowSize={7}
          contentInsetAdjustmentBehavior="never"
          style={outerLane?.scrollViewStyle}
          contentContainerStyle={[
            outerLane?.contentStyle,
            { paddingTop: geometry.headerHeight, paddingBottom },
          ]}
          onContentSizeChange={(_width, contentHeight) =>
            nativeOffset.apply(geometry.headerHeight, contentHeight, scroll)
          }
          {...edge.indicatorProps}
          scrollEnabled={!pinching}
          scrollEventThrottle={16}
          onScrollBeginDrag={() => {
            keepViewport();
            retireCommit();
          }}
          onScroll={e => {
            // Native callbacks from queued compensation commands do not own
            // the label, offset or range query while the fingers own layout.
            const y = e.nativeEvent.contentOffset.y;
            observeOffset(y);
            if (isPinching() || (nativeOffset.waiting() && y === 0)) return;
            offset.current = y;
            setVisibleWeek(scheduleWeekAtOffset(y, height, caption));
          }}
          renderItem={({ item: index }) => (
            <ScheduleContinuousWeek
              index={index}
              nativeAnchor={
                nativeAnchor
                  ? {
                      commit: nativeCommit,
                      rowTop: getItemLayout(null, index).offset,
                      confirm: confirmCommit,
                    }
                  : undefined
              }
              caption={caption}
              width={width}
              largeText={fontScale > 1.5}
              eventsForDay={eventsForDay}
              focusDate={date => {
                keepViewport();
                setFocusedDate(date);
              }}
              focusedDate={focusedDate}
              todayDate={today}
              selectedEvent={selectedEvent}
              selectionDisabled={selectionDisabled}
              selectEvent={selectEvent}
              density={density}
              weekHeight={height}
            />
          )}
        />
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
});
