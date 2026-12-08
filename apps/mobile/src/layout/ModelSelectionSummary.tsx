import { StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';
import { appColors } from './appColors';
import { appSpacing } from './appSpacing';
import { appRadii } from './appRadii';
import { appFontSizes, appLineHeights } from './appTypography';

/** Saved identity is informational, never a selectable row or an availability claim. */
export function ModelSelectionSummary({
  label,
  value,
  testID,
}: {
  readonly label?: string;
  readonly value: string;
  readonly testID: string;
}) {
  return (
    <View style={styles.card} testID={testID + '-card'}>
      <Text testID={testID}>
        {label ? <Text style={styles.label}>{label + '\n'}</Text> : null}
        <Text style={styles.value}>{value}</Text>
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // Fill and inset group informational identity without implying another selectable outlined row.
  card: {
    padding: appSpacing.lg,
    borderRadius: appRadii.xl,
    backgroundColor: appColors.surface,
    borderWidth: 0,
  },
  label: {
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.callout,
    color: appColors.secondary,
  },
  value: {
    fontSize: appFontSizes.headline,
    lineHeight: appLineHeights.title2,
    fontWeight: '600',
    color: appColors.text,
  },
});
