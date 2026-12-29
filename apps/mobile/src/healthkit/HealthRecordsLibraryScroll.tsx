import { StyleSheet, View } from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import { pageHeadingHorizontalInset } from '../layout/pageHeadingPresentation';
import { settingsListColors } from '../routes/settingsListColors';

/** A static separator keeps virtualized row identity stable during refresh. */
export function HealthRecordsCategoryDivider() {
  return (
    <View
      testID="health-record-category-divider"
      style={healthRecordsLibraryScrollStyles.divider}
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    />
  );
}

export const healthRecordsLibraryScrollStyles = StyleSheet.create({
  scroll: { flex: 1, minHeight: 0 },
  container: {
    paddingHorizontal: pageHeadingHorizontalInset,
    paddingBottom: appSpacing.bottom,
  },
  listHeader: { marginBottom: appSpacing.lg },
  divider: {
    // FlatList puts the separator inside the preceding cell, so own both gaps.
    marginVertical: appSpacing.sm,
    backgroundColor: settingsListColors.separator,
    height: StyleSheet.hairlineWidth,
  },
});
