import {
  Platform,
  requireNativeComponent,
  type ColorValue,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';

interface NativeProps extends ViewProps {
  readonly minimum: number;
  readonly maximum: number;
  readonly value: number;
  readonly step: number;
  readonly releaseOnly?: boolean;
  readonly minimumTrackTintColor?: ColorValue;
  readonly onSeekComplete?: (
    event: NativeSyntheticEvent<{ position: number }>,
  ) => void;
  readonly onRangeChange?: (
    event: NativeSyntheticEvent<{ position: number }>,
  ) => void;
}

/** Public UIKit range view; continuous and recording release events stay distinct. */
export const NativeAppSlider =
  Platform.OS === 'ios'
    ? requireNativeComponent<NativeProps>('AppSliderView')
    : null;
