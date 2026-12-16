import { StyleSheet, View } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';

/** Fixed top grip for a UIKit pageSheet. Let UIKit own the pull-down gesture. */
export function NavigationSheetGrabber({
  compact = false,
  testID,
}: {
  readonly compact?: boolean;
  readonly testID?: string;
}) {
  return (
    <View
      testID={testID}
      style={[styles.grabber, compact && styles.compactGrabber]}
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}

const styles = StyleSheet.create({
  grabber: {
    // Reserve the previous 26pt top inset outside the scroller so text cannot cover the cue.
    marginTop: appSpacing.sm,
    marginBottom: appSpacing.cozy,
    alignSelf: 'center',
    width: 36,
    height: 5,
    borderRadius: appRadii.full,
    backgroundColor: appColors.secondary,
  },
  compactGrabber: { marginTop: appSpacing.tight, marginBottom: appSpacing.sm },
});
