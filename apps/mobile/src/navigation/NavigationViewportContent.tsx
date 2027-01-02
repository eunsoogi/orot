import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  MeasuredLocalLayout,
  MeasuredSurfaceContent,
} from './MeasuredNavigationSurface';
import { type NavigationGeometryInsets } from './navigationGeometryContracts';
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
  readonly safeAreaInsets: NavigationGeometryInsets | null;
  readonly frame?: NavigationGeometryRect;
  readonly childHandlesSafeArea: boolean;
  readonly children: ReactNode;
}) {
  const initialMetrics = {
    frame: frame ?? { x: 0, y: 0, width: 0, height: 0 },
    insets: consumed ? zero : (safeAreaInsets ?? zero),
  };
  return (
    <MeasuredLocalLayout style={styles.fill} initialMetrics={initialMetrics}>
      {childHandlesSafeArea ? (
        <View style={styles.fill}>{children}</View>
      ) : (
        <MeasuredSurfaceContent
          edges={['top', 'right', 'left']}
          style={styles.fill}
          testID="navigation-safe-area-content"
        >
          {children}
        </MeasuredSurfaceContent>
      )}
    </MeasuredLocalLayout>
  );
}
const styles = StyleSheet.create({ fill: { flex: 1 } });
