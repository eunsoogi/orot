import { StyleSheet, View } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { useFloatingSettingsLayout } from '../layout/floatingSettingsInset';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';

const grabberHeight = 5;
const standardMargins = {
  marginTop: appSpacing.sm,
  marginBottom: appSpacing.cozy,
};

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

/** Keeps the reference grip centered on the safe body frame, not inside its
 * variable action padding. One flow spacer retains the original clearance. */
export function NavigationAnchoredSheetGrabber({
  testID,
}: {
  readonly testID: string;
}) {
  const { contentTop } = useFloatingSettingsLayout();
  return (
    <>
      <View
        pointerEvents="none"
        style={
          contentTop === undefined ? styles.reservedSpace : styles.titleTop
        }
      />
      <View
        pointerEvents="none"
        style={styles.anchoredSlot}
        testID={testID + '-anchor'}
      >
        <NavigationSheetGrabber testID={testID} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  grabber: {
    // Reserve the previous 26pt top inset outside the scroller so text cannot cover the cue.
    ...standardMargins,
    alignSelf: 'center',
    width: 36,
    height: grabberHeight,
    borderRadius: appRadii.full,
    backgroundColor: appColors.secondary,
  },
  reservedSpace: {
    height:
      standardMargins.marginTop + grabberHeight + standardMargins.marginBottom,
  },
  // Beside top buttons the title below starts where every page title does.
  titleTop: { height: pageHeadingStyles.inset.paddingTop },
  anchoredSlot: { position: 'absolute', top: 0, left: 0, right: 0 },
  compactGrabber: { marginTop: appSpacing.tight, marginBottom: appSpacing.sm },
});
