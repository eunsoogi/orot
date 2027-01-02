import {
  Platform,
  requireNativeComponent,
  type ColorValue,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';

export interface AppSliderRangeProps {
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

// Standard accessibility actions belong to the React surface, not the legacy manager.
type NativeProps = AppSliderRangeProps &
  Pick<
    ViewProps,
    'style' | 'accessible' | 'accessibilityElementsHidden' | 'testID'
  >;

/** Public UIKit range view; continuous and recording release events stay distinct. */
export const NativeAppSlider =
  Platform.OS === 'ios'
    ? requireNativeComponent<NativeProps>('AppSliderView')
    : null;
