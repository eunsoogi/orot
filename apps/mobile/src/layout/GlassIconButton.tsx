import {
  Platform,
  View,
  StyleSheet,
  Pressable,
  requireNativeComponent,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { AppSymbol } from './AppSymbol';
import { appColors } from './appColors';
import { appRadii } from './appRadii';

/** The top strip passes the same semantic action payload already used by the rail. */
type GlassIconNavigationAction = Readonly<{
  id: string;
  label: string;
  accessibilityLabel: string;
  testID: string;
  primary?: boolean;
  destructive?: boolean;
  neutralSelection?: boolean;
}>;

interface NativeProps extends ViewProps {
  navigationAction?: GlassIconNavigationAction;
  symbolName: string;
  visualScale: number;
  actionLabel: string;
  actionHint: string;
  actionTestID: string;
  actionSelected: boolean;
  disabled: boolean;
  busy: boolean;
  onGlassIconPress: () => void;
}
const NativeButton =
  Platform.OS === 'ios'
    ? requireNativeComponent<NativeProps>('GlassIconButton')
    : null;

/** Native UIKit owns the whole action; no transparent ancestor or duplicate React touch target. */
export function GlassIconButton({
  symbolName,
  accessibilityLabel,
  accessibilityHint = '',
  accessibilityState,
  disabled = false,
  onPress,
  style,
  testID = '',
  visualScale = 1,
  navigationAction,
}: {
  readonly navigationAction?: GlassIconNavigationAction;
  readonly visualScale?: number;
  readonly symbolName: string;
  readonly accessibilityLabel: string;
  readonly accessibilityHint?: string;
  readonly accessibilityRole?: 'button';
  readonly accessibilityState?: {
    disabled?: boolean;
    busy?: boolean;
    selected?: boolean;
  };
  readonly disabled?: boolean;
  readonly onPress?: () => void;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}) {
  const scale = Number.isFinite(visualScale)
    ? Math.max(0.5, Math.min(1, visualScale))
    : 1;
  // Mirror the native guard at the bridge boundary: stale queued events cannot activate a disabled action.
  const invoke = () => {
    if (!disabled) onPress?.();
  };
  const danger =
    navigationAction?.neutralSelection !== true &&
    navigationAction?.destructive === true;
  const prominent =
    !danger &&
    navigationAction?.neutralSelection !== true &&
    navigationAction?.primary === true;
  return NativeButton ? (
    <NativeButton
      symbolName={symbolName}
      navigationAction={navigationAction}
      visualScale={scale}
      actionLabel={accessibilityLabel}
      actionHint={accessibilityHint}
      actionTestID={testID}
      actionSelected={accessibilityState?.selected ?? false}
      disabled={disabled}
      busy={accessibilityState?.busy ?? false}
      onGlassIconPress={invoke}
      // Let UIKit shape and render its effect without a second React mask.
      style={[style, styles.native]}
      // actionTestID belongs to UIButton; a React testID also labels its Fabric wrapper.
    />
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ ...accessibilityState, disabled }}
      disabled={disabled}
      onPress={invoke}
      style={[
        style,
        (danger || prominent) && styles.fallbackTone,
        prominent && styles.fallbackPrimary,
      ]}
      testID={testID}
    >
      <View pointerEvents="none" style={{ transform: [{ scale }] }}>
        <AppSymbol
          name={symbolName}
          color={
            disabled
              ? appColors.secondary
              : danger
                ? appColors.danger
                : prominent
                  ? appColors.onPrimary
                  : appColors.text
          }
        />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fallbackTone: {
    borderRadius: appRadii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackPrimary: { backgroundColor: appColors.primaryAction },
  // UIKit owns the border. A React border shrinks the bridged control inside its layout box.
  native: { borderRadius: 0, borderWidth: 0, overflow: 'visible' },
});
