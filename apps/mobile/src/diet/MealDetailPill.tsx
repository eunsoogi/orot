import { Pressable, StyleSheet } from 'react-native';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

export function MealDetailPill({
  title,
  disabled,
  busy,
  selected,
  onPress,
  testID,
  accessibilityLabel,
  valueTestID,
}: {
  title: string;
  disabled: boolean;
  busy?: boolean;
  selected?: boolean;
  onPress(): void;
  testID: string;
  accessibilityLabel?: string | undefined;
  valueTestID?: string | undefined;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ selected, disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.target,
        (pressed || disabled) && styles.dimmed,
      ]}
      testID={testID}
    >
      <AppText
        style={[styles.label, selected && styles.selected]}
        testID={valueTestID}
      >
        {title}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  target: {
    minHeight: 48,
    minWidth: 44,
    maxWidth: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  dimmed: { opacity: 0.75 },
  label: {
    ...appTypography.body,
    fontWeight: '500',
    backgroundColor: appColors.surface,
    borderRadius: appRadii.full,
    overflow: 'hidden',
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.sm,
    color: appColors.text,
    textAlign: 'center',
  },
  selected: {
    backgroundColor: appColors.primarySoft,
    color: appColors.primaryText,
    fontWeight: '700',
  },
});
