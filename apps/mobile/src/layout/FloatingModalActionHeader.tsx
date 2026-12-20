import type { ReactNode } from 'react';
import { I18nManager, StyleSheet, View } from 'react-native';
import { SafeAreaView, type EdgeInsets } from 'react-native-safe-area-context';
import type { NavigationGlassAction } from '../navigation/NavigationGlassSurface';
import { GlassIconButton } from './GlassIconButton';
import { appSpacing } from './appSpacing';
import { pageHeadingHorizontalInset } from './pageHeadingPresentation';

export const floatingModalActionTarget = 44;
const target = floatingModalActionTarget;

/** An existing modal header owns the action, not its scrolling content.
 * Mount inside the modal's safe area, as a sibling of its clipped body. */
export function FloatingModalActionHeader({
  label,
  onPress,
  testID,
  disabled,
  symbol = 'xmark',
  gutter = pageHeadingHorizontalInset,
  leadingGutter,
  children,
  includeSideInsets = false,
  companion,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID?: string;
  readonly disabled?: boolean;
  readonly symbol?: string;
  readonly gutter?: number;
  readonly leadingGutter?: number;
  readonly children?: ReactNode;
  readonly includeSideInsets?: boolean;
  /** Optional peer stays in the same reserved floating header, never over the body. */
  readonly companion?: {
    readonly action: NavigationGlassAction & {
      readonly neutralSelection?: true;
    };
    readonly onPress: () => void;
  };
}) {
  const chrome = (
    <View
      pointerEvents="box-none"
      style={[
        styles.header,
        children != null && {
          paddingEnd: gutter + (companion ? 2 : 1) * (target + appSpacing.sm),
          paddingStart: leadingGutter,
        },
      ]}
      testID="floating-modal-action-header"
    >
      {children}
      <FloatingModalActionOverlay
        gutter={gutter}
        testID="floating-modal-action-overlay"
      >
        <GlassIconButton
          accessibilityLabel={label}
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          disabled={disabled}
          symbolName={symbol}
          onPress={onPress}
          style={styles.target}
          testID={testID}
        />
        {companion && (
          <GlassIconButton
            navigationAction={companion.action}
            accessibilityLabel={companion.action.accessibilityLabel}
            accessibilityRole="button"
            accessibilityState={{
              disabled: companion.action.disabled,
              busy: companion.action.busy,
            }}
            disabled={companion.action.disabled}
            onPress={companion.onPress}
            style={styles.target}
            symbolName={companion.action.systemImageName ?? 'checkmark'}
            testID={companion.action.testID}
          />
        )}
      </FloatingModalActionOverlay>
    </View>
  );
  return includeSideInsets ? (
    <SafeAreaView edges={['left', 'right']}>{chrome}</SafeAreaView>
  ) : (
    chrome
  );
}

/** Absolute shared action hit targets; the overlay itself never intercepts a gesture. */
function FloatingModalActionOverlay({
  children,
  gutter,
  top = 0,
  testID,
}: {
  readonly children: ReactNode;
  readonly gutter: number;
  readonly top?: number;
  readonly testID: string;
}) {
  return (
    <View
      pointerEvents="box-none"
      style={[styles.floating, { top, end: gutter }]}
      testID={testID}
    >
      {children}
    </View>
  );
}

export function FloatingModalPageActions({
  actions,
  onAction,
  gutter = pageHeadingHorizontalInset,
  insets,
  testID,
}: {
  readonly actions: readonly NavigationGlassAction[];
  readonly onAction: (id: string) => void;
  readonly gutter?: number;
  readonly insets: Pick<EdgeInsets, 'top' | 'left' | 'right'>;
  readonly testID: string;
}) {
  return (
    <FloatingModalActionOverlay
      gutter={gutter + (I18nManager.isRTL ? insets.left : insets.right)}
      top={insets.top}
      testID={testID}
    >
      {actions.map(action => (
        <GlassIconButton
          key={action.id}
          navigationAction={action}
          accessibilityLabel={action.accessibilityLabel ?? action.label}
          accessibilityRole="button"
          accessibilityState={{ disabled: action.disabled, busy: action.busy }}
          disabled={action.disabled}
          symbolName={action.systemImageName ?? 'xmark'}
          onPress={() => {
            if (!action.disabled) onAction(action.id);
          }}
          style={styles.target}
          testID={action.testID}
        />
      ))}
    </FloatingModalActionOverlay>
  );
}

const styles = StyleSheet.create({
  header: { minHeight: target, justifyContent: 'center' },
  floating: {
    position: 'absolute',
    zIndex: 2,
    flexDirection: 'row',
    gap: appSpacing.sm,
  },
  target: { width: target, height: target },
});
