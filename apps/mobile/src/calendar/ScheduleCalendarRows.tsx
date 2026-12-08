import type { ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { CalendarWeekdayHeader } from './CalendarMonthHeader';
import { formatCalendarMonth } from './calendarMonth';
import { ScheduleMonthGrid } from './ScheduleMonthGrid';
import NativeAnchor from './OrotScheduleAnchorCommitNativeComponent';
import type { ScheduleAnchorCommit } from './scheduleAnchorCommit';
import { scheduleWeekDays, scheduleWeekMonth } from './scheduleWeekLayout';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

type Props = Omit<
  ComponentProps<typeof ScheduleMonthGrid>,
  'days' | 'gridTestID'
> & {
  readonly index: number;
  readonly caption: number;
  readonly nativeAnchor?: {
    readonly commit: ScheduleAnchorCommit | null;
    readonly rowTop: number;
    readonly confirm: (generation: number, y: number) => void;
  };
};

/** Keeps month markers inside the measured week so the fixed heading can stay pinned. */
export function ScheduleContinuousWeek({
  index,
  caption,
  nativeAnchor,
  ...grid
}: Props) {
  const month = scheduleWeekMonth(index);
  const row = (
    <>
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
    </>
  );
  if (!nativeAnchor) return <View>{row}</View>;
  const command =
    nativeAnchor.commit?.index === index ? nativeAnchor.commit : null;
  return (
    <NativeAnchor
      generation={command?.generation ?? 0}
      rowTop={nativeAnchor.rowTop}
      rowHeight={(grid.weekHeight ?? 0) + (month ? caption : 0)}
      targetY={command?.offset ?? 0}
      onCommittedAnchor={e =>
        nativeAnchor.confirm(e.nativeEvent.generation, e.nativeEvent.y)
      }
    >
      {row}
    </NativeAnchor>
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
    fontSize: appFontSizes.sectionLarge,
    fontWeight: '700',
    color: appColors.text,
    marginBottom: appSpacing.cozy,
  },
  weekdays: {
    borderBottomColor: appColors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: appSpacing.sm,
  },
  marker: {
    fontSize: appFontSizes.title2,
    fontWeight: '700',
    color: appColors.text,
    textAlignVertical: 'center',
    paddingTop: appSpacing.compact,
  },
});
