import {
  Pressable,
  StyleSheet,
  Text,
  type ButtonProps,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type View,
  type ViewStyle,
} from 'react-native';
import type { ComponentRef, ReactNode, Ref } from 'react';
import { AppButtonListContent } from './AppButtonListContent';
import { AppButtonProgress } from './AppButtonProgress';
import {
  appButtonSizeGeometry,
  filledButtonGeometry,
} from './appButtonGeometry';
import { appColors } from './appColors';
import { appRadii } from './appRadii';
import { appSpacing } from './appSpacing';
import { appFontSizes, appLineHeights } from './appTypography';
export type AppButtonVariant =
  | 'primary'
  | 'secondary'
  | 'neutral'
  | 'list'
  | 'text'
  | 'destructive'
  | 'cancel';
export type AppButtonSize = keyof typeof appButtonSizeGeometry;
interface AppButtonProps extends ButtonProps {
  /** Selects the action surface and semantic emphasis. */
  readonly variant?: AppButtonVariant;
  /** Compact keeps a 44pt target; labels can still grow with Dynamic Type. */
  readonly size?: AppButtonSize;
  /** Shows progress and prevents repeated activation while the caller is busy. */
  readonly busy?: boolean;
  /** Opt in only when pressing the busy control performs a different action, such as cancel. */
  readonly pressableWhileBusy?: boolean;
  /** Optional visual icon or other non-interactive content for a list row. */
  readonly leadingContent?: ReactNode;
  /** Supporting row text, also included in the default accessible name. */
  readonly summary?: string;
  /** Optional visual truncation only; the accessible name retains the whole title. */
  readonly titleNumberOfLines?: number;
  /** Optional text styling such as tabular numerals for live progress labels. */
  readonly titleStyle?: StyleProp<TextStyle>;
  /** Optional visual chevron or other non-interactive content for a list row. */
  readonly trailingContent?: ReactNode;
  /** Optional caller framing for a feature-specific control state. */
  readonly style?: StyleProp<ViewStyle>;
  /** `link` for an action that opens another screen in place, such as "등록한 식사 보기". */
  readonly accessibilityRole?: 'button' | 'link';
  readonly accessibilityValue?: PressableProps['accessibilityValue'];
  readonly accessibilityActions?: PressableProps['accessibilityActions'];
  readonly onAccessibilityAction?: PressableProps['onAccessibilityAction'];
  /** The pressable host, such as for moving VoiceOver to it. */
  readonly ref?: Ref<ComponentRef<typeof View>>;
}

/**
 * Shared action control for filled, neutral-surface, list and text treatments.
 * The primary default preserves existing callers; new secondary actions should
 * opt into an explicit variant so the action hierarchy remains clear.
 * Caller styles add feature-local framing without replacing the shared target geometry.
 */
export function AppButton({
  title,
  color,
  disabled,
  onPress,
  testID,
  accessibilityLabel,
  accessibilityHint,
  accessibilityState,
  accessibilityRole = 'button',
  accessibilityValue,
  accessibilityActions,
  onAccessibilityAction,
  variant = 'primary',
  size = 'regular',
  style: callerStyle,
  busy,
  pressableWhileBusy,
  leadingContent,
  summary,
  titleNumberOfLines,
  titleStyle,
  trailingContent,
  ref,
}: AppButtonProps) {
  const isBusy = Boolean(busy ?? accessibilityState?.busy);
  const isDisabled = Boolean(disabled || (isBusy && !pressableWhileBusy));
  const labelColor = labelColors[variant];
  const progressColor =
    variant === 'primary' ? appColors.onPrimary : labelColor;
  const hasListContent =
    leadingContent != null || summary != null || trailingContent != null;
  const accessibleName =
    accessibilityLabel ?? [title, summary].filter(Boolean).join(', ');
  // Resolve the actual paint with the same precedence as the rendered frame.
  const frame: ViewStyle | null | undefined = StyleSheet.flatten([
    styles.button,
    variantStyles[variant],
    size === 'compact' && styles.compact,
    callerStyle,
    color ? { backgroundColor: color } : null,
    isDisabled && styles.disabled,
  ]);
  const filledShape =
    frame?.backgroundColor && frame.backgroundColor !== 'transparent'
      ? filledButtonGeometry(size, frame)
      : undefined;
  return (
    <Pressable
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibleName}
      accessibilityHint={accessibilityHint}
      accessibilityValue={accessibilityValue}
      accessibilityActions={isDisabled ? undefined : accessibilityActions}
      onAccessibilityAction={isDisabled ? undefined : onAccessibilityAction}
      accessibilityState={{
        ...accessibilityState,
        busy: isBusy,
        disabled: isDisabled,
      }}
      disabled={isDisabled}
      onPress={onPress}
      ref={ref}
      style={[frame, filledShape]}
      testID={testID}
    >
      {isBusy ? (
        <AppButtonProgress
          color={progressColor}
          testID={testID ? `${testID}-progress` : undefined}
        />
      ) : null}
      {hasListContent ? (
        <AppButtonListContent
          leadingContent={leadingContent}
          summary={summary}
          title={title}
          titleNumberOfLines={titleNumberOfLines}
          titleStyle={[
            styles.label,
            labelStyles[variant],
            styles.listContentTitle,
            titleStyle,
          ]}
          trailingContent={trailingContent}
        />
      ) : (
        <Text
          allowFontScaling
          numberOfLines={titleNumberOfLines}
          ellipsizeMode="tail"
          style={[styles.label, labelStyles[variant], titleStyle]}
        >
          {title}
        </Text>
      )}
    </Pressable>
  );
}
const labelColors = {
  primary: appColors.onPrimary,
  secondary: appColors.primaryText,
  neutral: appColors.text,
  list: appColors.text,
  text: appColors.primaryText,
  destructive: appColors.danger,
  cancel: appColors.secondary,
} as const;
const styles = StyleSheet.create({
  button: {
    borderRadius: appRadii.control,
    ...appButtonSizeGeometry.regular,
    // Short labels still need a usable hit area in both dimensions.
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
    // Keep progress beside its label without adding a nested layout surface.
    flexDirection: 'row',
    gap: appSpacing.sm,
  },
  compact: {
    borderRadius: appRadii.md,
    ...appButtonSizeGeometry.compact,
  },
  primary: { backgroundColor: appColors.primaryAction },
  label: {
    color: appColors.onPrimary,
    flexShrink: 1,
    fontSize: appFontSizes.body,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: appLineHeights.callout,
  },
  primaryLabel: { color: appColors.onPrimary },
  disabled: { opacity: 0.45 },
  surface: { backgroundColor: appColors.surface, borderWidth: 0 },
  secondaryLabel: { color: appColors.primaryText },
  neutralLabel: { color: appColors.text },
  list: {
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'flex-start',
    backgroundColor: 'transparent',
    borderWidth: 0,
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.sm,
  },
  listLabel: { color: appColors.text, textAlign: 'left' },
  listContentTitle: { fontWeight: '500' },
  text: {
    backgroundColor: 'transparent',
    borderWidth: 0,
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.sm,
  },
  textLabel: { color: appColors.primaryText },
  destructive: {
    backgroundColor: appColors.dangerSurface,
    borderColor: appColors.danger,
    borderWidth: 1,
  },
  destructiveLabel: { color: appColors.danger },
  cancel: { backgroundColor: 'transparent', borderWidth: 0 },
  cancelLabel: { color: appColors.secondary },
});
const variantStyles: Record<AppButtonVariant, ViewStyle> = {
  primary: styles.primary,
  secondary: styles.surface,
  neutral: styles.surface,
  list: styles.list,
  text: styles.text,
  destructive: styles.destructive,
  cancel: styles.cancel,
};
const labelStyles: Record<AppButtonVariant, TextStyle> = {
  primary: styles.primaryLabel,
  secondary: styles.secondaryLabel,
  neutral: styles.neutralLabel,
  list: styles.listLabel,
  text: styles.textLabel,
  destructive: styles.destructiveLabel,
  cancel: styles.cancelLabel,
};
