import {
  type ColorValue,
  Platform,
  requireNativeComponent,
  StyleSheet,
  View,
  type ViewProps,
} from 'react-native';
import { appColors } from './appColors';

type GlassProps = ViewProps & {
  readonly rectangularMaterial?: boolean;
  /** Native Glass optical radius for a rectangular slot, not an ancestor mask. */
  readonly roundedBoxCornerRadius?: number;
  /** Bottom taper of an otherwise fully covered rectangular header. */
  readonly taperedMaterialHeight?: number;
  /** Solid accessibility material must end before any content below the header. */
  readonly solidTaperBottomInset?: number;
  /** Fade out at the top instead, for text at the bottom of a screen. The solid
   * inset then counts from the top. */
  readonly tapersUpward?: boolean;
  /** The caller's screen canvas: the title blur only pulls content toward it,
   * and the opaque fallback fills with it, so an empty canvas stays unchanged. */
  readonly canvasColor?: ColorValue;
};

const NativeGlass =
  Platform.OS === 'ios'
    ? requireNativeComponent<GlassProps>('ComposerGlassView')
    : null;

/** Wraps the existing UIKit Glass surface without taking over its host’s touch or accessibility handling. */
export function NativeGlassBackdrop({
  testID,
  rectangularMaterial,
  roundedBoxCornerRadius,
  taperedMaterialHeight,
  solidTaperBottomInset,
  tapersUpward,
  canvasColor,
}: GlassProps = {}) {
  return NativeGlass ? (
    <NativeGlass
      testID={testID}
      rectangularMaterial={rectangularMaterial}
      roundedBoxCornerRadius={roundedBoxCornerRadius}
      taperedMaterialHeight={taperedMaterialHeight}
      solidTaperBottomInset={solidTaperBottomInset}
      tapersUpward={tapersUpward}
      canvasColor={canvasColor}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    />
  ) : (
    <View
      testID={testID}
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: canvasColor ?? appColors.surface,
          [tapersUpward ? 'top' : 'bottom']: solidTaperBottomInset ?? 0,
          ...(roundedBoxCornerRadius !== undefined && {
            borderRadius: roundedBoxCornerRadius,
            borderCurve: 'continuous',
          }),
        },
      ]}
    />
  );
}
