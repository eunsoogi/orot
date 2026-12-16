import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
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
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID?: string;
  readonly disabled?: boolean;
  readonly symbol?: string;
  readonly gutter?: number;
  readonly children?: ReactNode;
  readonly includeSideInsets?: boolean;
}) {
  const chrome = (
    <View
      pointerEvents="box-none"
      style={[
        styles.header,
        children != null && { paddingEnd: gutter + target + appSpacing.sm },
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
  floating: { position: 'absolute', top: 0, zIndex: 2 },
  target: { width: target, height: target },
});
