import {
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
}: GlassProps = {}) {
  return NativeGlass ? (
    <NativeGlass
      testID={testID}
      rectangularMaterial={rectangularMaterial}
      taperedMaterialHeight={taperedMaterialHeight}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    />
  ) : (
    <View
      testID={testID}
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: appColors.surface }]}
    />
  );
}
