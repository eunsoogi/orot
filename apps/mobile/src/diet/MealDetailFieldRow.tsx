import { Pressable, StyleSheet, View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

/** One control represents one editable saved meal value. */
export function MealDetailFieldRow({
  label,
  value,
  detail,
  valueTestID,
  detailTestID,
  disabled,
  onPress,
  testID,
}: {
  label: string;
  value: string;
  detail?: string;
  valueTestID?: string;
  detailTestID?: string;
  disabled: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[label, value, detail].filter(Boolean).join(', ')}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={styles.row}
      testID={testID}
    >
      <View style={styles.text}>
        <Text style={appTypography.footnote}>{label}</Text>
        <Text style={appTypography.body} testID={valueTestID}>
          {value}
        </Text>
        {detail ? (
          <Text style={styles.detail} testID={detailTestID}>
            {detail}
          </Text>
        ) : null}
      </View>
      <AppSymbol name="pencil" size={16} color={appColors.secondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.sm,
    minHeight: 44,
    paddingVertical: appSpacing.xs,
  },
  text: { flex: 1, minWidth: 0 },
  detail: { ...appTypography.footnote, color: appColors.secondary },
});
