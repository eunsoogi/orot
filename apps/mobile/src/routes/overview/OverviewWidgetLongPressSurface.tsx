import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import {
  Platform,
  requireNativeComponent,
  View,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';
import { ChartPointerPressAllowed } from '../../ui/charts/chartPointerPressAllowed';

export type OverviewWidgetLongPress = Readonly<{
  phase: 'begin' | 'change' | 'end' | 'cancel';
  sequence: number;
  x: number;
  y: number;
  localX: number;
  localY: number;
}>;

interface DragViewProps extends ViewProps {
  readonly dragEnabled: boolean;
  readonly onWidgetLongPress: (
    event: NativeSyntheticEvent<OverviewWidgetLongPress>,
  ) => void;
}
const NativeSurface =
  Platform.OS === 'ios'
    ? requireNativeComponent<DragViewProps>('OverviewWidgetLongPressView')
    : null;

/** Report a native one-finger hold anywhere on the card. Ordinary taps and scrolls
 * pass through; the touch that became a drag must not also select a chart mark. */
export function OverviewWidgetLongPressSurface({
  children,
  enabled,
  onDrag,
  testID,
}: {
  readonly children: ReactNode;
  readonly enabled: boolean;
  readonly onDrag: (sample: OverviewWidgetLongPress) => boolean | void;
  readonly testID: string;
}) {
  const active = useRef(false);
  const suppressChartPress = useRef(false);
  const allowChartPress = useCallback(() => !suppressChartPress.current, []);
  const clearSuppression = useRef<
    ReturnType<typeof requestAnimationFrame> | undefined
  >(undefined);
  useEffect(
    () => () => {
      if (clearSuppression.current !== undefined)
        cancelAnimationFrame(clearSuppression.current);
    },
    [],
  );
  if (!NativeSurface) return children;
  return (
    <View
      onStartShouldSetResponderCapture={() => {
        if (!active.current) suppressChartPress.current = false;
        return false;
      }}
      onMoveShouldSetResponderCapture={() => active.current}
      onResponderTerminationRequest={() => true}
    >
      <NativeSurface
        dragEnabled={enabled}
        testID={testID}
        onWidgetLongPress={({ nativeEvent }) => {
          const { phase } = nativeEvent;
          if (phase === 'begin') {
            if (clearSuppression.current !== undefined)
              cancelAnimationFrame(clearSuppression.current);
            active.current = onDrag(nativeEvent) === true;
            // The UIKit hold already won, even if storage/layout rejects a drag.
            suppressChartPress.current = true;
            return;
          }
          if (active.current) onDrag(nativeEvent);
          if (phase === 'end' || phase === 'cancel') {
            active.current = false;
            // Keep the same touch's JS onPress from racing native gesture end.
            clearSuppression.current = requestAnimationFrame(() => {
              suppressChartPress.current = false;
              clearSuppression.current = undefined;
            });
          }
        }}
      >
        <ChartPointerPressAllowed.Provider value={allowChartPress}>
          {/* React Native mounts a replaced middle child of a legacy native view
              only when that view itself updates later. Without this one stable
              native child, flattened card rows become its direct children and a
              value that arrives after loading stays blank. */}
          <View collapsable={false}>{children}</View>
        </ChartPointerPressAllowed.Provider>
      </NativeSurface>
    </View>
  );
}
