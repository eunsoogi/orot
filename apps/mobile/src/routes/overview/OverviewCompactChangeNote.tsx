import { StyleSheet, View } from 'react-native';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText as Text } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';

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
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 32 },
  note: { flexShrink: 1, fontSize: 15, color: appColors.secondary },
});
