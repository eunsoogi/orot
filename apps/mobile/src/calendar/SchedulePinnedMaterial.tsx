import {
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { NativeGlassBackdrop } from '../layout/NativeGlassBackdrop';
import { ScheduleCalendarHeader } from './ScheduleCalendarRows';
import { scheduleWeekHeight, scheduleWeekOffset } from './scheduleWeekLayout';

/** Measure once per geometry change, including Dynamic Type and optional notices.
 * Calendar offsets are still expressed in the logical viewport below the header. */
export function useSchedulePinnedViewport() {
  const viewport = useRef<ComponentRef<typeof View>>(null);
  const top = useRef(0);
  const [headerHeight, setHeaderHeight] = useState(0);
  return {
    viewport,
    headerHeight,
    viewportTop: () => top.current + headerHeight,
    onHeaderLayout: ({ nativeEvent }: LayoutChangeEvent) => {
      const { height } = nativeEvent.layout;
      if (Number.isFinite(height) && height > 0) setHeaderHeight(height);
    },
    onViewportLayout: () =>
      viewport.current?.measure((_x, _y, _w, _h, _pageX, pageY) => {
        top.current = pageY;
      }),
  };
}

/** The native list can clamp a pre-layout positioning command. Keep the
 * requested offset until actual content size arrives or the user takes over. */
export function useScheduleInitialOffset(
  initial: number,
  fontScale: number,
  caption: number,
) {
  const position = useRef({
    x: 0,
    y: scheduleWeekOffset(initial, scheduleWeekHeight(0, fontScale), caption),
  }).current;
  const pending = useRef<number | null>(position.y);
  return useMemo(
    () => ({
      position,
      cancel: () => {
        pending.current = null;
      },
      waiting: () => pending.current !== null,
      update(value: number) {
        if (pending.current !== null) pending.current = value;
      },
      apply(
        headerHeight: number,
        contentHeight: number,
        scroll: (offset: number) => void,
      ) {
        const target = pending.current;
        if (!headerHeight || contentHeight <= headerHeight || target === null)
          return;
        pending.current = null;
        scroll(target);
      },
    }),
    [position],
  );
}

/** A single native blur sits under crisp interactive React content and above the
 * one moving scroll surface. The effect ends exactly at the weekday divider. */
export function SchedulePinnedMaterial({
  heading,
  visible,
  onLayout,
}: {
  readonly heading?: ReactNode;
  readonly visible: { year: number; month: number };
  readonly onLayout: (event: LayoutChangeEvent) => void;
}) {
  return (
    <View
      onLayout={onLayout}
      pointerEvents="box-none"
      style={styles.header}
      testID="schedule-pinned-header"
    >
      <NativeGlassBackdrop
        rectangularMaterial
        testID="schedule-pinned-material"
      />
      {heading ? <View style={styles.heading}>{heading}</View> : null}
      <ScheduleCalendarHeader visible={visible} />
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 1,
    overflow: 'hidden',
  },
  heading: { gap: 16, marginBottom: 16 },
});
