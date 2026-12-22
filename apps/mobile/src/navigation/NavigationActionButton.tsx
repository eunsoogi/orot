import { useContext } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT as railSize } from './navigationRootLayout';
import { COMPACT_APP_SYMBOL_POINT_SIZE } from '../layout/iconSizing';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';

interface NavigationActionButtonProps {
  readonly accessibilityLabel: string;
  readonly accessibilityHint?: string;
  readonly disabled: boolean;
  /** Blocked for a moment only, so it must not flash as unavailable. */
  readonly paused?: boolean;
  readonly busy?: boolean;
  readonly isDarkAppearance: boolean;
  readonly symbol?: string;
  readonly onPress: () => void;
  readonly primary?: boolean;
  readonly destructive?: boolean;
  readonly circular?: boolean;
  readonly rail?: boolean;
  readonly clearChrome?: boolean;
  readonly testID?: string;
}

/** Keep one accessible action name when the compact chrome only shows its symbol. */
export function NavigationActionButton({
  accessibilityLabel,
  accessibilityHint,
  disabled,
  paused = false,
  busy,
  isDarkAppearance,
  symbol = 'ellipsis',
  onPress,
  primary: primaryProp = false,
  destructive = false,
  circular = false,
  rail = false,
  clearChrome = false,
  testID,
}: NavigationActionButtonProps) {
  const { retainedRailActivation } = useContext(
    NavigationWindowActionAttachment,
  );
  // Danger wins over primary. Clear chrome distinguishes actions by glyph only.
  const primary = primaryProp && !destructive;
  const chromeGlyph = destructive
    ? appColors.danger
    : primary
      ? appColors.primaryText
      : appColors.text;
  return (
    <Pressable
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={
        retainedRailActivation
          ? () => {
              if (retainedRailActivation.current()) onPress();
            }
          : onPress
      }
      style={[
        styles.action,
        circular && styles.circular,
        rail && styles.rail,
        !clearChrome && rail && !primary && styles.railSurface,
        isDarkAppearance && !primary && styles.darkAction,
        !clearChrome &&
          rail &&
          !primary &&
          isDarkAppearance &&
          styles.darkRailSurface,
        !clearChrome && primary && styles.primaryAction,
        !clearChrome && destructive && styles.destructiveAction,
        // Filled inline fallbacks match the native capsule; fixed icon rails keep their geometry.
        !rail && !circular && (primary || destructive) && styles.filled,
        disabled && !paused && styles.disabled,
      ]}
      testID={testID}
    >
      <AppSymbol
        name={symbol}
        size={rail ? COMPACT_APP_SYMBOL_POINT_SIZE : 20}
        color={
          clearChrome
            ? chromeGlyph
            : destructive
              ? appColors.danger
              : primary
                ? appColors.onPrimary
                : isDarkAppearance
                  ? // eslint-disable-next-line orot-design/no-raw-color-literals -- Non-glass navigation fallback keeps its own rail palette (#191f28 / #f7f8fa, 15.6:1) switched by useColorScheme; moving it to appColors is a visual change.
                    '#f7f8fa'
                  : appColors.primaryText
        }
      />
    </Pressable>
  );
}

const circularSize = 50;

const styles = StyleSheet.create({
  action: {
    alignItems: 'center',
    borderColor: appColors.border,
    borderRadius: appRadii.xxl,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 50,
    minWidth: 72,
    paddingHorizontal: appSpacing.sm,
  },
  circular: {
    borderRadius: circularSize / 2,
    width: circularSize,
    height: circularSize,
    minWidth: 50,
    paddingHorizontal: 0,
  },
  rail: {
    minWidth: railSize,
    width: railSize,
    minHeight: railSize,
    paddingHorizontal: 0,
  },
  /* eslint-disable orot-design/no-raw-color-literals -- Non-glass navigation fallback keeps its own rail palette (#191f28 / #f7f8fa, 15.6:1) switched by useColorScheme; moving it to appColors is a visual change. */
  railSurface: { backgroundColor: '#ffffff' },
  darkRailSurface: { backgroundColor: '#191f28' },
  darkAction: { borderColor: '#ffffff' },
  /* eslint-enable orot-design/no-raw-color-literals */
  primaryAction: {
    backgroundColor: appColors.primaryAction,
    borderColor: appColors.primaryAction,
  },
  destructiveAction: {
    backgroundColor: appColors.dangerSurface,
    borderColor: appColors.danger,
  },
  filled: { borderRadius: appRadii.full },
  disabled: { opacity: 0.55 },
});
