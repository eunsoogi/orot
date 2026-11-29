import type { ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { CalendarWeekdayHeader } from './CalendarMonthHeader';
import { formatCalendarMonth } from './calendarMonth';
import { ScheduleMonthGrid } from './ScheduleMonthGrid';
import { scheduleWeekDays, scheduleWeekMonth } from './scheduleWeekLayout';

type Props = Omit<
  ComponentProps<typeof ScheduleMonthGrid>,
  'days' | 'gridTestID'
> & { readonly index: number; readonly caption: number };

/** Keeps month markers inside the measured week so the fixed heading can stay pinned. */
export function ScheduleContinuousWeek({ index, caption, ...grid }: Props) {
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
        {...grid}
        days={scheduleWeekDays(index)}
        gridTestID={`schedule-week-${index}`}
      />
    </View>
  );
}

/** Separates the pinned month and weekdays from the moving weeks. */
export function ScheduleCalendarHeader({
  visible,
}: {
  readonly visible: { year: number; month: number };
}) {
  return (
    <>
      <Text
        style={styles.month}
        accessibilityRole="header"
        testID="calendar-month-title"
      >
        {formatCalendarMonth(visible.year, visible.month)}
      </Text>
      <View style={styles.weekdays} testID="schedule-pinned-weekdays">
        <CalendarWeekdayHeader />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  month: {
    fontSize: 23,
    fontWeight: '700',
    color: appColors.text,
    marginBottom: 14,
  },
  weekdays: {
    borderBottomColor: appColors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 8,
  },
  marker: {
    fontSize: 19,
    fontWeight: '700',
    color: appColors.text,
    textAlignVertical: 'center',
    paddingTop: 10,
  },
});
