import {
  Pressable,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

interface Props {
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly selected: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly variant: 'preset' | 'sharing';
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/** A portion choice keeps the row's sizing separate from its touch target.
 * Labels can wrap or grow without shrinking to fit a fixed-height button. */
export function MealFoodPortionChoice({
  label,
  accessibilityLabel = label,
  selected,
  disabled = false,
  onPress,
  variant,
  style,
  testID,
}: Props) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        style,
        styles.choice,
        styles[variant],
        selected && styles.selected,
        disabled ? styles.disabled : pressed && styles.pressed,
      ]}
      testID={testID}
    >
      <AppText style={[styles.label, selected && styles.selectedLabel]}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  choice: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.xs,
    borderWidth: 1,
    borderColor: appColors.border,
    backgroundColor: appColors.surface,
  },
  preset: { borderRadius: appRadii.xxl },
  sharing: { borderRadius: appRadii.control },
  selected: { backgroundColor: appColors.primarySoft },
  label: {
    ...appTypography.subheadStrong,
    textAlign: 'center',
    maxWidth: '100%',
  },
  selectedLabel: { color: appColors.primaryText },
  pressed: { opacity: 0.84 },
  disabled: { opacity: 0.56 },
});
