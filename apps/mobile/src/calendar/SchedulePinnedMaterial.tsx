import {
  createContext,
  useContext,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  I18nManager,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useNavigationContentFrame } from '../navigation/navigationContentFrame';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { calendarStyles } from './calendarStyles';
import { NativeGlassBackdrop } from '../layout/NativeGlassBackdrop';
import { ScheduleCalendarHeader } from './ScheduleCalendarRows';
import { scheduleWeekHeight, scheduleWeekOffset } from './scheduleWeekLayout';
import { appSpacing } from '../layout/appSpacing';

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

/** Only lend the owning viewport's outer gutters to the decorative layer.
 * The actual measured header must match the full route content lane. */
function useScheduleMaterialGutters(witness: {
  width: number;
  height: number;
}) {
  const frame = useNavigationContentFrame();
  const inset = useNavigationContentInset();
  if (
    !frame ||
    !Number.isFinite(witness.width) ||
    !Number.isFinite(witness.height) ||
    witness.width <= 0 ||
    witness.height <= 0
  )
    return;
  const {
    availableContentFrame: content,
    viewportFrame: viewport,
    windowFrame: window,
  } = frame;
  const firstGutter = inset.paddingLeft ?? calendarStyles.container.padding;
  const lastGutter = inset.paddingRight ?? calendarStyles.container.padding;
  if (Math.abs(witness.width + firstGutter + lastGutter - content.width) > 1)
    return;
  const left = Math.max(viewport.x, window.x);
  const top = Math.max(viewport.y, window.y);
  const right = Math.min(viewport.x + viewport.width, window.x + window.width);
  const topGutter = inset.paddingTop ?? calendarStyles.flatContainer.paddingTop;
  const bottom = Math.min(
    viewport.y + viewport.height,
    window.y + window.height,
  );
  const divider = content.y + topGutter + witness.height;
  if (
    ![
      left,
      right,
      top,
      bottom,
      divider,
      content.x,
      content.y,
      content.width,
    ].every(Number.isFinite) ||
    left > content.x ||
    right < content.x + content.width ||
    top > content.y ||
    divider > bottom ||
    frame.reservedRegions.some(
      ({ kind, isActive, frame: seam }) =>
        kind === 'division' &&
        isActive &&
        seam.x < right &&
        seam.x + seam.width > left &&
        seam.y < divider &&
        seam.y + seam.height > top,
    )
  )
    return;
  const rtl = I18nManager.isRTL;
  const bleedLeft = content.x - left + (rtl ? lastGutter : firstGutter);
  const bleedRight =
    right - content.x - content.width + (rtl ? firstGutter : lastGutter);
  return {
    start: -(rtl ? bleedRight : bleedLeft),
    end: -(rtl ? bleedLeft : bleedRight),
    top: -(content.y - top + topGutter),
  };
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
  const [witness, setWitness] = useState({ width: 0, height: 0 });
  const gutters = useScheduleMaterialGutters(witness);
  return (
    <View
      onLayout={event => {
        const { width, height } = event.nativeEvent.layout;
        setWitness(previous =>
          previous.width === width && previous.height === height
            ? previous
            : { width, height },
        );
        onLayout(event);
      }}
      pointerEvents="box-none"
      style={styles.header}
      testID="schedule-pinned-header"
    >
      <View pointerEvents="none" style={[styles.backdrop, gutters]}>
        <NativeGlassBackdrop
          rectangularMaterial
          testID="schedule-pinned-material"
        />
      </View>
      {heading ? (
        <SchedulePinnedHeadingContext.Provider value>
          <View style={styles.heading}>{heading}</View>
        </SchedulePinnedHeadingContext.Provider>
      ) : null}
      <ScheduleCalendarHeader visible={visible} />
    </View>
  );
}

const SchedulePinnedHeadingContext = createContext(false);

/** Both timeline variants render their one fixed heading through this host. */
export function useIsPinnedScheduleHeading() {
  return useContext(SchedulePinnedHeadingContext);
}

const styles = StyleSheet.create({
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 1,
  },
  backdrop: { position: 'absolute', top: 0, start: 0, end: 0, bottom: 0 },
  heading: { gap: appSpacing.lg, marginBottom: appSpacing.lg },
});
