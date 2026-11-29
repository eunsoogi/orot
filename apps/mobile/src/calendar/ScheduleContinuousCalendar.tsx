import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  StyleSheet,
  View,
  VirtualizedList,
  useWindowDimensions,
} from 'react-native';
import type { Appointment } from '@orot/storage';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { CalendarWeekdayHeader } from './CalendarMonthHeader';
import { ScheduleMonthGrid } from './ScheduleMonthGrid';
import { useScheduleWeekPinch } from './useScheduleWeekPinch';
import { useScheduleVisibleEvents } from './useScheduleVisibleEvents';
import {
  calendarDateKey,
  calendarEventDayRange,
  formatCalendarMonth,
  type CalendarQueryWindow,
} from './calendarMonth';
import {
  calendarOccurrenceKey,
  projectCalendarMonthEvents,
} from './calendarMonthEvents';
import type {
  CalendarAccessState,
  CalendarEvent,
  CalendarRangeBridge,
} from './types';
import {
  SCHEDULE_WEEK_COUNT,
  scheduleWeekAtOffset,
  scheduleWeekDays,
  scheduleWeekIndex,
  scheduleWeekMonth,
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
}: Props) {
  const now = new Date();
  const today = calendarDateKey(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  );
  const { fontScale, width } = useWindowDimensions();
  const caption = Math.ceil(44 * Math.max(1, fontScale));
  const initial = useRef(scheduleWeekIndex(today)).current;
  const list = useRef<VirtualizedList<number>>(null);
  const viewport = useRef<View>(null);
  const top = useRef(0);
  const offset = useRef<number | null>(null);
  const touched = useRef(false);
  const initialFocusApplied = useRef(false);
  const [visibleWeek, setVisibleWeek] = useState(initial);
  const [focusedDate, setFocusedDate] = useState(today);
  const scroll = useCallback((value: number) => {
    offset.current = value;
    list.current?.scrollToOffset({ offset: value, animated: false });
  }, []);
  const defaultHeight = useRef(92);
  const readOffset = () =>
    offset.current ??
    scheduleWeekOffset(initial, defaultHeight.current, caption);
  const { density, height, pinching, responders } = useScheduleWeekPinch({
    fontScale,
    caption,
    scroll,
    currentOffset: readOffset,
    viewportTop: () => top.current,
  });
  defaultHeight.current = height;
  const ranged = useScheduleVisibleEvents(
    rangeBridge,
    access,
    visibleWeek,
    coverage,
  );
  const items = useMemo(
    () =>
      projectCalendarMonthEvents(
        [
          ...new Map(
            [...ranged, ...events].map(event => [
              calendarOccurrenceKey(event),
              event,
            ]),
          ).values(),
        ],
        linkedAppointment,
      ).flatMap(item => {
        const range = calendarEventDayRange(item.event);
        return range ? [{ ...item, ...range }] : [];
      }),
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
      offset: scheduleWeekOffset(index, height, caption),
    }),
    [height, caption],
  );

  useEffect(() => {
    if (touched.current || initialFocusApplied.current || !candidatesLoaded)
      return;
    // Preserve the previous saved-event/first-candidate entry, but never
    // reposition a calendar the user has already begun to browse.
    initialFocusApplied.current = true;
    const first = items.find(item => item.isNextVisit) ?? items[0];
    if (!first) return;
    const index = scheduleWeekIndex(first.startDay);
    setFocusedDate(first.startDay);
    setVisibleWeek(index);
    scroll(scheduleWeekOffset(index, height, caption));
  }, [candidatesLoaded, items, caption, height, scroll]);

  const visible = scheduleVisibleWeekMonth(visibleWeek);
  return (
    <View style={styles.fill} testID="schedule-continuous-calendar">
      <Text
        style={styles.month}
        accessibilityRole="header"
        testID="calendar-month-title"
      >
        {formatCalendarMonth(visible.year, visible.month)}
      </Text>
      <CalendarWeekdayHeader />
      <View
        ref={viewport}
        collapsable={false}
        style={styles.fill}
        testID="schedule-week-viewport"
        onLayout={() =>
          viewport.current?.measure(
            (_x, _y, _width, _height, _pageX, pageY) => {
              top.current = pageY;
            },
          )
        }
        {...responders}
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
          initialNumToRender={14}
          windowSize={7}
          contentInsetAdjustmentBehavior="never"
          scrollEnabled={!pinching}
          scrollEventThrottle={16}
          onScrollBeginDrag={() => {
            touched.current = true;
          }}
          onScroll={e => {
            const y = e.nativeEvent.contentOffset.y;
            if (!pinching) offset.current = y;
            setVisibleWeek(scheduleWeekAtOffset(y, height, caption));
          }}
          renderItem={({ item: index }) => {
            const month = scheduleWeekMonth(index);
            return (
              <View>
                {month ? (
                  <Text
                    accessibilityRole="header"
                    style={[styles.marker, { height: caption }]}
                  >
                    {formatCalendarMonth(month.year, month.month)}
                  </Text>
                ) : null}
                <ScheduleMonthGrid
                  width={width}
                  largeText={fontScale > 1.5}
                  days={scheduleWeekDays(index)}
                  eventsForDay={eventsForDay}
                  focusDate={setFocusedDate}
                  focusedDate={focusedDate}
                  todayDate={today}
                  selectedEvent={selectedEvent}
                  selectionDisabled={selectionDisabled}
                  selectEvent={selectEvent}
                  density={density}
                  weekHeight={height}
                  gridTestID={`schedule-week-${index}`}
                />
              </View>
            );
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  month: {
    fontSize: 23,
    fontWeight: '700',
    color: appColors.text,
    marginBottom: 6,
  },
  marker: {
    fontSize: 19,
    fontWeight: '700',
    color: appColors.text,
    textAlignVertical: 'center',
    paddingTop: 10,
  },
});
