import {
  Platform,
  requireNativeComponent,
  StyleSheet,
  View,
  type ViewProps,
} from 'react-native';
import { appColors } from './appColors';

type GlassProps = ViewProps & { readonly rectangularMaterial?: boolean };

const NativeGlass =
  Platform.OS === 'ios'
    ? requireNativeComponent<GlassProps>('ComposerGlassView')
    : null;

/** Wraps the existing UIKit Glass surface without taking over its host’s touch or accessibility handling. */
export function NativeGlassBackdrop({
  testID,
  rectangularMaterial,
}: GlassProps = {}) {
  return NativeGlass ? (
    <NativeGlass
      testID={testID}
      rectangularMaterial={rectangularMaterial}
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
