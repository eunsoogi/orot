import { useRef, type ReactNode } from 'react';
import {
  Platform,
  View,
  StyleSheet,
  Pressable,
  requireNativeComponent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { AppText } from './AppText';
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

export type SystemSelectionChoice = Readonly<{
  id: string;
  label: string;
  disabled?: boolean;
}>;

interface NativeProps extends ViewProps {
  selector?: {
    value: string;
    choices: readonly (SystemSelectionChoice & { checked: boolean })[];
  };
  onMenuChoice?: (event: NativeSyntheticEvent<{ id: string }>) => void;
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
      style={[style, (danger || prominent) && styles.fallbackTone]}
      testID={testID}
    >
      <View pointerEvents="none" style={{ transform: [{ scale }] }}>
        {navigationAction && !symbolName ? (
          <AppText
            numberOfLines={1}
            style={[
              styles.fallbackLabel,
              {
                color: disabled
                  ? appColors.secondary
                  : danger
                    ? appColors.danger
                    : prominent
                      ? appColors.primaryText
                      : appColors.text,
              },
            ]}
          >
            {navigationAction.label}
          </AppText>
        ) : (
          <AppSymbol
            name={symbolName}
            color={
              disabled
                ? appColors.secondary
                : danger
                  ? appColors.danger
                  : prominent
                    ? appColors.primaryText
                    : appColors.text
            }
          />
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fallbackLabel: { textAlign: 'center' },
  fallbackTone: {
    borderRadius: appRadii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // UIKit owns the border. A React border shrinks the bridged control inside its layout box.
  native: { borderRadius: 0, borderWidth: 0, overflow: 'visible' },
});

/** Paint stays in the shared select row. The native button alone handles taps,
 * accessibility and the system UIMenu; React never mounts an option list. */
export function SystemSelectionMenu({
  label,
  value,
  selected,
  choices,
  disabled,
  onSelect,
  children,
  testID,
}: {
  readonly label: string;
  readonly value: string;
  readonly selected?: string;
  readonly choices: readonly SystemSelectionChoice[];
  readonly disabled?: boolean;
  readonly onSelect: (id: string) => void;
  readonly children: ReactNode | ((control: ReactNode) => ReactNode);
  readonly testID: string;
}) {
  const blocked = disabled || choices.length === 0;
  const live = useRef({ choices, onSelect, blocked });
  live.current = { choices, onSelect, blocked };
  const control = NativeButton ? (
    <NativeButton
      actionLabel={label}
      actionHint=""
      actionSelected={false}
      actionTestID={testID}
      symbolName=""
      visualScale={1}
      disabled={Boolean(blocked)}
      busy={false}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={{ text: value }}
      accessibilityState={{ disabled: Boolean(blocked) }}
      selector={{
        value,
        choices: choices.map(choice => ({
          ...choice,
          checked: selected === choice.id,
        })),
      }}
      onGlassIconPress={() => {}}
      onMenuChoice={({ nativeEvent: { id } }) => {
        const current = live.current;
        if (
          !current.blocked &&
          current.choices.some(choice => choice.id === id && !choice.disabled)
        )
          current.onSelect(id);
      }}
      style={StyleSheet.absoluteFill}
    />
  ) : null;
  // A shared list row may place a second accessible action above this full-row
  // native hit target while keeping that action in its natural layout.
  if (typeof children === 'function') return <>{children(control)}</>;
  return (
    <View>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {children}
      </View>
      {control}
    </View>
  );
}
