import { Pressable, StyleSheet, View } from 'react-native';
import { AppButtonProgress } from './AppButtonProgress';
import { AppSymbol } from './AppSymbol';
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
  forward = false,
  stretch = false,
  outlined = false,
  borderlessWhenInactive = false,
  compactSource = false,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly testID?: string;
  readonly accessibilityHint?: string;
  readonly forward?: boolean;
  readonly compactSource?: boolean;
  /** Keep the capsule distinct against the saved report reader. */
  readonly outlined?: boolean;
  readonly borderlessWhenInactive?: boolean;
  /** Stack related actions at the same width even when one label wraps. */
  readonly stretch?: boolean;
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
      style={stretch ? [styles.target, styles.stretch] : styles.target}
      testID={testID}
    >
      {({ pressed }) => (
        <View
          testID={outlined && testID ? `${testID}-capsule` : undefined}
          style={[
            styles.capsule,
            compactSource && styles.sourceCapsule,
            outlined && styles.outlined,
            stretch && styles.fluid,
            inactive && (!outlined || muted) && styles.inactiveCapsule,
            outlined && muted && styles.outlinedMuted,
            inactive && borderlessWhenInactive && styles.borderless,
            pressed && !inactive && styles.pressed,
          ]}
        >
          {busy ? (
            <AppButtonProgress
              color={appColors.primaryText}
              testID={testID ? `${testID}-progress` : undefined}
            />
          ) : null}
          {compactSource && !busy ? (
            <AppSymbol
              name="doc.text"
              size={appFontSizes.footnote}
              color={muted ? appColors.secondary : appColors.primaryText}
            />
          ) : null}
          <AppText
            style={[
              styles.label,
              muted && styles.mutedLabel,
              busy && styles.busyLabel,
            ]}
          >
            {label}
          </AppText>
          {forward && !busy ? (
            <AppSymbol
              name="chevron.forward"
              size={appFontSizes.caption}
              color={muted ? appColors.secondary : appColors.primaryText}
            />
          ) : null}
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
  stretch: { alignSelf: 'stretch' },
  fluid: { minWidth: 0, borderColor: appColors.secondary },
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
  sourceCapsule: {
    minWidth: 0,
    minHeight: 26,
    paddingVertical: appSpacing.micro,
  },
  outlined: {
    backgroundColor: appColors.background,
    borderColor: appColors.border,
    borderWidth: 1,
  },
  inactiveCapsule: {
    backgroundColor: appColors.border,
    borderColor: appColors.secondary,
    borderWidth: StyleSheet.hairlineWidth,
  },
  borderless: { borderWidth: 0 },
  // Preserve the report reader's outline while generation is busy.
  outlinedMuted: {
    borderWidth: 1,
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
  busyLabel: { color: appColors.text },
});
