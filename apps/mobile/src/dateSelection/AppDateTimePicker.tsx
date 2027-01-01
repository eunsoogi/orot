import { useState } from 'react';
import {
  Platform,
  requireNativeComponent,
  StyleSheet,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';

type Selection = NativeSyntheticEvent<{ timestamp: number; utcOffset: number }>;
type Measurement = NativeSyntheticEvent<{ width: number; height: number }>;

type PickerOptions = Readonly<{
  mode: 'time' | 'datetime';
  display: 'spinner' | 'inline';
  locale?: string;
  timeZoneName?: string;
}>;

interface NativePickerProps extends ViewProps, PickerOptions {
  readonly timestamp: number;
  readonly minimumTimestamp?: number;
  readonly maximumTimestamp?: number;
  readonly onDateChange: (event: Selection) => void;
  readonly onPickerDismiss?: () => void;
  readonly onMeasuredSize: (event: Measurement) => void;
}

const NativePicker =
  Platform.OS === 'ios'
    ? requireNativeComponent<NativePickerProps>('AppDateTimePicker')
    : null;

type Props = PickerOptions &
  Readonly<{
    accessibilityLabel?: string;
    testID: string;
    value: Date;
    minimumDate?: Date;
    maximumDate?: Date;
    onValueChange: (value: Date) => void;
    onDismiss?: () => void;
  }>;

/** UIKit owns the picker geometry and selection; callers own temporary drafts. */
export function AppDateTimePicker({
  value,
  minimumDate,
  maximumDate,
  onValueChange,
  onDismiss,
  ...options
}: Props) {
  const [height, setHeight] = useState(0);
  if (!NativePicker) return null;
  return (
    <NativePicker
      {...options}
      collapsable={false}
      style={[styles.picker, { height }]}
      timestamp={value.getTime()}
      minimumTimestamp={minimumDate?.getTime()}
      maximumTimestamp={maximumDate?.getTime()}
      onDateChange={({ nativeEvent }) => {
        const selected = new Date(nativeEvent.timestamp);
        if (Number.isFinite(selected.getTime())) onValueChange(selected);
      }}
      onPickerDismiss={onDismiss}
      onMeasuredSize={({ nativeEvent }) => {
        const { width, height: measuredHeight } = nativeEvent;
        if (
          Number.isFinite(width) &&
          width > 0 &&
          Number.isFinite(measuredHeight) &&
          measuredHeight > 0
        )
          setHeight(measuredHeight);
      }}
    />
  );
}

const styles = StyleSheet.create({
  picker: { alignSelf: 'stretch' },
});
