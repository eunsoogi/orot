import { StyleSheet, View, type ViewProps } from 'react-native';
import { NativeAppSlider, type AppSliderRangeProps } from './NativeAppSlider';

interface Props extends ViewProps {
  readonly range: AppSliderRangeProps;
  readonly thumbTestID?: string;
}

/** The React surface owns accessibility and layout; its hidden native child owns range gestures. */
export function AppSliderSurface({
  range,
  thumbTestID = 'app-slider-thumb',
  ...props
}: Props) {
  if (!NativeAppSlider) return null;
  return (
    <View
      {...props}
      accessible
      accessibilityRole="adjustable"
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
    >
      <NativeAppSlider
        {...range}
        style={styles.slider}
        accessible={false}
        accessibilityElementsHidden
        testID={thumbTestID}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  slider: { width: '100%', minHeight: 44 },
});
