import { useContext } from 'react';
import { ActivityIndicator, View, type ColorValue } from 'react-native';
import { NavigationMotionContext } from '../navigation/NavigationMotionContext';
import { AppSymbol } from './AppSymbol';

/** A busy button's progress. Under Reduce Motion it is a still clock, since
 * the system spinner cannot be shown without turning. */
export function AppButtonProgress({
  color,
  testID,
}: {
  readonly color: ColorValue;
  readonly testID?: string;
}) {
  const reduceMotion = useContext(NavigationMotionContext);
  return reduceMotion ? (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={testID}
    >
      <AppSymbol name="clock" size={16} color={color} />
    </View>
  ) : (
    <ActivityIndicator
      accessibilityElementsHidden
      color={color}
      importantForAccessibility="no-hide-descendants"
      size="small"
      testID={testID}
    />
  );
}
