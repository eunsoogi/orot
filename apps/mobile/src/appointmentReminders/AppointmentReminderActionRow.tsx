import { useState } from 'react';
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type { ReactNode } from 'react';
import { appSpacing } from '../layout/appSpacing';

const ACTION_LABEL_MIN_WIDTH = 92;
const MINIMUM_TOUCH_TARGET = 44;

/** Measure a reminder container's layout width while ignoring sub-half-point jitter. */
export function useMeasuredReminderWidth() {
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    const nextWidth = layout.width;
    if (!Number.isFinite(nextWidth) || nextWidth <= 0) return;
    setMeasuredWidth(previous =>
      previous !== null && Math.abs(previous - nextWidth) < 0.5
        ? previous
        : nextWidth,
    );
  };
  return { measuredWidth, onLayout };
}

/** Measures the local row so scaled action cells wrap within the card width. */
export function AppointmentReminderActionRow({
  children,
  style,
  textScale,
}: {
  readonly children: (minimumCellWidth: number) => ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly textScale: number;
}) {
  const { measuredWidth, onLayout } = useMeasuredReminderWidth();
  // Cap the scaled label width to this row; AppButton retains its 44pt target.
  const minimumCellWidth =
    measuredWidth === null
      ? MINIMUM_TOUCH_TARGET
      : Math.min(ACTION_LABEL_MIN_WIDTH * textScale, measuredWidth);

  return (
    <View
      onLayout={onLayout}
      style={[styles.row, style]}
      testID="appointment-reminder-actions"
    >
      {children(minimumCellWidth)}
    </View>
  );
}

/** Applies the shared width threshold while letting each button keep its native target. */
export function AppointmentReminderActionCell({
  children,
  minimumWidth,
}: {
  readonly children: ReactNode;
  readonly minimumWidth: number;
}) {
  return (
    <View style={[styles.cell, { minWidth: minimumWidth }]}>{children}</View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'stretch',
    gap: appSpacing.sm,
    minWidth: 0,
  },
  cell: { flexBasis: 0, flexGrow: 1, flexShrink: 0 },
});
