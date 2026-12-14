import { I18nManager, StyleSheet, TextInput } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

/** The amount is the flexible leading field of the shared tinted input row. */
export function MealFoodInlineNumber({
  label,
  value,
  saving,
  onChangeText,
}: {
  label: string;
  value: string;
  saving: boolean;
  onChangeText(text: string): void;
}) {
  return (
    <TextInput
      accessibilityLabel={label}
      editable={!saving}
      keyboardType="decimal-pad"
      maxLength={12}
      onChangeText={onChangeText}
      style={[styles.value, I18nManager.isRTL ? styles.rtl : styles.ltr]}
      value={value}
    />
  );
}

const styles = StyleSheet.create({
  ltr: { textAlign: 'left' },
  rtl: { textAlign: 'right' },
  value: {
    ...appTypography.pageTitle,
    color: appColors.text,
    minHeight: 54,
    minWidth: 0,
    paddingVertical: appSpacing.xs,
  },
});
