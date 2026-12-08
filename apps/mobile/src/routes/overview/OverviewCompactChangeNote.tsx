import { StyleSheet, View } from 'react-native';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText as Text } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes } from '../../layout/appTypography';

/** A secondary-colour note for a shown metric that is not compared. */
export function OverviewCompactChangeNote({
  symbol,
  text,
  testID,
}: {
  readonly symbol: string;
  readonly text: string;
  readonly testID: string;
}) {
  return (
    <View
      accessible
      accessibilityRole="text"
      style={styles.row}
      testID={testID}
    >
      <AppSymbol name={symbol} size={20} color={appColors.secondary} />
      <Text style={styles.note}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.md,
    minHeight: 32,
  },
  note: {
    flexShrink: 1,
    fontSize: appFontSizes.callout,
    color: appColors.secondary,
  },
});
