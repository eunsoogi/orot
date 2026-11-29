import {
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { NavigationMotionContext } from '../navigation/NavigationMotionContext';
import { calendarMonthGrid, shiftCalendarMonth } from './calendarMonth';
import { ScheduleMonthGrid } from './ScheduleMonthGrid';
import type { ComponentProps } from 'react';

type Direction = -1 | 1;
type Month = { year: number; month: number };

/** Move the current and adjacent pages on a single track, then commit only once it settles. */
export function ScheduleMonthPager({
  month,
  grid,
  moveMonth,
}: {
  readonly month: Month;
  readonly grid: ComponentProps<typeof ScheduleMonthGrid>;
  readonly moveMonth: (direction: Direction) => void;
}) {
  const reduceMotion = useContext(NavigationMotionContext);
  const translation = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  const density = useRef(0);
  const recordDensity = useCallback((value: number) => {
    density.current = value;
  }, []);
  const [side, setSide] = useState<Direction | null>(null);
  const settling = useRef(false);
  const offsetRef = useRef(0);
  const pageWidth = width || grid.width;
  const currentMonth = month.year * 12 + month.month;

  useLayoutEffect(() => {
    translation.stopAnimation();
    translation.setValue(0);
    offsetRef.current = 0;
    settling.current = false;
    setSide(null);
    return () => translation.stopAnimation();
  }, [currentMonth, pageWidth, reduceMotion, translation]);

  function drag(offset: number) {
    if (settling.current) return;
    setSide(offset === 0 ? null : offset < 0 ? 1 : -1);
    offsetRef.current = Math.max(-pageWidth, Math.min(pageWidth, offset));
    translation.setValue(offsetRef.current);
  }

  function settle(direction?: Direction) {
    if (settling.current || (!direction && !offsetRef.current)) return;
    const commit = () => {
      if (direction) moveMonth(direction);
      else {
        translation.setValue(0);
        offsetRef.current = 0;
        setSide(null);
        settling.current = false;
      }
    };
    settling.current = true;
    if (reduceMotion || !pageWidth) {
      commit();
      return;
    }
    if (direction) setSide(direction);
    Animated.timing(translation, {
      toValue: direction ? -direction * pageWidth : 0,
      duration: 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) commit();
    });
  }

  const adjacent = side
    ? shiftCalendarMonth(month.year, month.month, side)
    : null;
  return (
    <View
      onLayout={event => setWidth(event.nativeEvent.layout.width)}
      style={styles.clip}
      testID="schedule-month-pager"
    >
      <Animated.View style={{ transform: [{ translateX: translation }] }}>
        <ScheduleMonthGrid
          {...grid}
          onHorizontalDrag={drag}
          onHorizontalCancel={() => settle()}
          onDensityChange={recordDensity}
          onSwipeMonth={settle}
        />
        {adjacent && side ? (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
            style={[
              styles.preview,
              { left: side * pageWidth, width: pageWidth },
            ]}
            testID="schedule-adjacent-month"
          >
            <ScheduleMonthGrid
              {...grid}
              days={calendarMonthGrid(adjacent.year, adjacent.month)}
              density={density.current}
            />
          </View>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  preview: { position: 'absolute', top: 0 },
});
