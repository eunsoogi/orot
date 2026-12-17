import { StyleSheet } from 'react-native';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';

export function FeatureModelCatalogIssue({
  message,
}: {
  readonly message: string;
}) {
  return (
    <AppText accessibilityRole="alert" style={styles.issue}>
      {message}
    </AppText>
  );
}

const styles = StyleSheet.create({
  issue: {
    paddingHorizontal: appSpacing.md,
    paddingBottom: appSpacing.xs,
    color: appColors.danger,
  },
});
