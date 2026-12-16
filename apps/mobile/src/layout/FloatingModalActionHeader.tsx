import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NavigationGlassAction } from '../navigation/NavigationGlassSurface';
import { GlassIconButton } from './GlassIconButton';
import { appSpacing } from './appSpacing';
import { pageHeadingHorizontalInset } from './pageHeadingPresentation';

const target = 44;

/** An existing modal header owns the action, not its scrolling content.
 * Mount inside the modal's safe area, as a sibling of its clipped body. */
export function FloatingModalActionHeader({
  label,
  onPress,
  testID,
  disabled,
  symbol = 'xmark',
  gutter = pageHeadingHorizontalInset,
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
        },
      ]}
      testID="floating-modal-action-header"
    >
      {children}
      <View
        pointerEvents="box-none"
        style={[styles.floating, { end: gutter }]}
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
      </View>
    </View>
  );
  return includeSideInsets ? (
    <SafeAreaView edges={['left', 'right']}>{chrome}</SafeAreaView>
  ) : (
    chrome
  );
}

const styles = StyleSheet.create({
  header: { minHeight: target, justifyContent: 'center' },
  floating: {
    position: 'absolute',
    top: 0,
    zIndex: 2,
    flexDirection: 'row',
    gap: appSpacing.sm,
  },
  target: { width: target, height: target },
});
