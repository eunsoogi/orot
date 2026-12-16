import {
  Pressable,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { AppSymbol } from './AppSymbol';
import { AppText } from './AppText';
import { appColors } from './appColors';
import { appSpacing } from './appSpacing';

/** Use the same accessible option in all compact select lists; an unselected
 * option does not reserve a legacy model icon or checkmark card. */
export function CompactSelectOption({
  label,
  selected,
  disabled,
  onPress,
  testID,
  style,
}: {
  readonly label: string;
  readonly selected: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled: disabled === true }}
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
      style={[styles.row, style]}
      testID={testID}
    >
      <AppText style={styles.label}>{label}</AppText>
      {selected ? (
        <AppSymbol name="checkmark" size={14} color={appColors.text} />
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  label: { flex: 1, minWidth: 0, color: appColors.text },
});

export const compactSelectRowStyle = styles.row;
