import { StyleSheet, View } from 'react-native';
import { appColors } from '../layout/appColors';

/** Decorative full-row separation; never an extra accessibility or touch target. */
export function SettingsNotificationDivider({
  inset = 0,
  testID = 'settings-notification-divider',
}: {
  inset?: number;
  testID?: string;
}) {
  return (
    <View
      accessible={false}
      pointerEvents="none"
      importantForAccessibility="no"
      testID={testID}
      style={[styles.horizontal, { marginHorizontal: inset }]}
    />
  );
}
const styles = StyleSheet.create({
  horizontal: {
    height: StyleSheet.hairlineWidth,
    alignSelf: 'stretch',
    backgroundColor: appColors.border,
  },
});
