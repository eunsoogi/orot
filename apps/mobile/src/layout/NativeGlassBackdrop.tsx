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
  /** Bottom taper of an otherwise fully covered rectangular header. */
  readonly taperedMaterialHeight?: number;
  /** Solid accessibility material must end before any content below the header. */
  readonly solidTaperBottomInset?: number;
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
  taperedMaterialHeight,
  solidTaperBottomInset,
  canvasColor,
}: GlassProps = {}) {
  return NativeGlass ? (
    <NativeGlass
      testID={testID}
      rectangularMaterial={rectangularMaterial}
      taperedMaterialHeight={taperedMaterialHeight}
      solidTaperBottomInset={solidTaperBottomInset}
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
          bottom: solidTaperBottomInset ?? 0,
        },
      ]}
    />
  );
}
