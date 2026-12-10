import { Pressable, StyleSheet, View } from 'react-native';
import { AppButtonProgress } from './AppButtonProgress';
import { AppText } from './AppText';
import { appColors } from './appColors';
import { appRadii } from './appRadii';
import { appSpacing } from './appSpacing';
import { appFontSizes } from './appTypography';

/** A shared capsule treatment; each report keeps its own action and busy state. */
export function ReportActionButton({
  label,
  onPress,
  busy = false,
  disabled = false,
  testID,
  accessibilityHint,
  outlined = false,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly testID?: string;
  readonly accessibilityHint?: string;
  /** Keep the capsule distinguishable inside report readers with a plain surface. */
  readonly outlined?: boolean;
}) {
  const inactive = disabled || busy;
  const muted = disabled && !busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ busy, disabled: inactive }}
      disabled={inactive}
      onPress={inactive ? undefined : onPress}
      style={styles.target}
      testID={testID}
    >
      {({ pressed }) => (
        <View
          testID={outlined && testID ? `${testID}-capsule` : undefined}
          style={[
            styles.capsule,
            outlined && styles.outlined,
            muted && styles.mutedCapsule,
            pressed && !inactive && styles.pressed,
          ]}
        >
          {busy ? (
            <AppButtonProgress
              color={appColors.primaryText}
              testID={testID ? `${testID}-progress` : undefined}
            />
          ) : null}
          <AppText style={[styles.label, muted && styles.mutedLabel]}>
            {label}
          </AppText>
        </View>
      )}
    </Pressable>
  );
}

const reportActionWidth = 132;
const minimumHitHeight = 44;

const styles = StyleSheet.create({
  target: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    minHeight: minimumHitHeight,
    justifyContent: 'center',
  },
  capsule: {
    minWidth: reportActionWidth,
    minHeight: appSpacing.xxxl,
    borderRadius: appRadii.full,
    backgroundColor: appColors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.xs,
    gap: appSpacing.xs,
  },
  outlined: {
    backgroundColor: appColors.background,
    borderColor: appColors.border,
    borderWidth: 1,
  },
  mutedCapsule: {
    backgroundColor: appColors.border,
    borderColor: appColors.secondary,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pressed: { backgroundColor: appColors.primarySoft },
  label: {
    flexShrink: 1,
    color: appColors.primaryText,
    fontSize: appFontSizes.footnote,
    fontWeight: '700',
    textAlign: 'center',
  },
  mutedLabel: { color: appColors.secondary },
});
