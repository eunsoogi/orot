import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  type EdgeInsets,
} from 'react-native-safe-area-context';
import type { NavigationGeometryRect } from './navigationGeometry';

const zero = { top: 0, right: 0, bottom: 0, left: 0 };

/** The nested provider reports only unconsumed edges; never repeat shell reservations. */
export function NavigationViewportContent({
  consumed,
  safeAreaInsets,
  frame,
  childHandlesSafeArea,
  children,
}: {
  readonly consumed: boolean;
  readonly safeAreaInsets: EdgeInsets | null;
  readonly frame?: NavigationGeometryRect;
  readonly childHandlesSafeArea: boolean;
  readonly children: ReactNode;
}) {
  return (
    <SafeAreaProvider
      style={styles.fill}
      initialMetrics={{
        frame: frame ?? { x: 0, y: 0, width: 0, height: 0 },
        insets: consumed ? zero : (safeAreaInsets ?? zero),
      }}
    >
      {childHandlesSafeArea ? (
        <View style={styles.fill}>{children}</View>
      ) : (
        <SafeAreaView
          edges={['top', 'right', 'left']}
          style={styles.fill}
          testID="navigation-safe-area-content"
        >
          {children}
        </SafeAreaView>
      )}
    </SafeAreaProvider>
  );
}
const styles = StyleSheet.create({ fill: { flex: 1 } });
