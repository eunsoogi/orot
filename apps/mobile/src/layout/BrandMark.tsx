import { StyleSheet, View } from 'react-native';
import { HealthDecoration } from './HealthDecoration';
import { appColors } from './appColors';

/** Decorative app mark shared by the startup screen and Welcome onboarding.
 * It carries no text and stays hidden from accessibility. */
export function BrandMark({
  size,
  testID,
}: {
  readonly size: number;
  readonly testID?: string;
}) {
  return (
    <View
      testID={testID}
      style={[
        styles.mark,
        { width: size, height: size, borderRadius: size * 0.28 },
      ]}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {/* The open ring and pale satellite reproduce the app icon's silhouette. */}
      <HealthDecoration
        decoration={{ kind: 'brand' }}
        style={styles.decoration}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  mark: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: appColors.primary,
    flexShrink: 0,
  },
  decoration: { width: '72%', height: '72%' },
});
