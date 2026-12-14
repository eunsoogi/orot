import { StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

export function MealFoodInlineNumber({
  label,
  hideLabel,
  emphasis,
  value,
  saving,
  paired,
  integer,
  onChangeText,
}: {
  label: string;
  hideLabel?: boolean;
  emphasis?: boolean;
  value: string;
  saving: boolean;
  paired?: boolean;
  integer?: boolean;
  onChangeText(text: string): void;
}) {
  const { fontScale } = useWindowDimensions();
  const large = fontScale >= 1.6;
  return (
    <View
      style={[
        styles.row,
        paired && styles.paired,
        paired && large && styles.single,
      ]}
    >
      {hideLabel ? null : <Text style={styles.label}>{label}</Text>}
      <TextInput
        accessibilityLabel={label}
        editable={!saving}
        keyboardType={integer ? 'number-pad' : 'decimal-pad'}
        maxLength={12}
        onChangeText={onChangeText}
        style={[
          styles.value,
          emphasis && styles.emphasis,
          large && styles.largeValue,
        ]}
        value={value}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 44,
    minWidth: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    columnGap: appSpacing.sm,
    rowGap: appSpacing.xs,
  },
  paired: { flexGrow: 1, flexBasis: 204, maxWidth: '100%' },
  single: { flexBasis: '100%' },
  label: {
    ...appTypography.subhead,
    color: appColors.secondary,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 104,
  },
  value: {
    ...appTypography.body,
    color: appColors.text,
    backgroundColor: appColors.surface,
    borderRadius: appRadii.control,
    minHeight: 44,
    minWidth: 76,
    maxWidth: '100%',
    width: 88,
    paddingHorizontal: appSpacing.sm,
    textAlign: 'center',
  },
  emphasis: { backgroundColor: appColors.background },
  largeValue: { width: 132 },
});
