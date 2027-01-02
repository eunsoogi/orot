import { navigationText } from '../i18n/navigation';
import type { ReactNode } from 'react';
import {
  View,
  useColorScheme,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { MeasuredSurfaceContent } from './MeasuredNavigationSurface';
import { navigationActionBarStyles as styles } from './navigationActionBarStyles';

/** Hosts the measurable bottom row and keeps the portal-mounted rail in its lane. */
export function NavigationBarHost({
  hostStyle,
  isRightRail,
  keyboardVisible,
  hasRootTabs,
  centeredRoot,
  pageLeft,
  pageDock,
  commitFallback,
  pageWidth,
  safeAreaHandledByParent,
  singleRow,
  surfacePosition,
  status,
}: {
  hostStyle: StyleProp<ViewStyle>;
  isRightRail: boolean;
  keyboardVisible: boolean;
  hasRootTabs: boolean;
  centeredRoot?: 'beside' | 'above';
  pageLeft: number;
  pageDock: ReactNode;
  commitFallback?: ReactNode;
  pageWidth: number;
  safeAreaHandledByParent: boolean;
  singleRow: boolean;
  surfacePosition: ReactNode;
  status?: 'pending' | 'unfit';
}) {
  const isDark = useColorScheme() === 'dark';
  const contextualFallback =
    !isRightRail && !hasRootTabs && !singleRow && !status;
  // Key both siblings so a compact/rail transition never remounts the measured surface.
  const leading = (
    <View
      key="navigation"
      pointerEvents={status ? 'none' : 'box-none'}
      accessibilityElementsHidden={Boolean(status)}
      importantForAccessibility={status ? 'no-hide-descendants' : 'auto'}
      style={
        status ? styles.measurementHost : isRightRail ? styles.fill : undefined
      }
    >
      {surfacePosition}
    </View>
  );
  const page = pageDock ? (
    <View
      key="page"
      pointerEvents="box-none"
      style={
        isRightRail
          ? styles.pageRail
          : singleRow
            ? hasRootTabs
              ? centeredRoot === 'above'
                ? [styles.raisedPage, { width: pageWidth }]
                : centeredRoot === 'beside'
                  ? [
                      styles.trailingPage,
                      {
                        right: 0,
                        bottom: 0,
                        width: pageWidth,
                        justifyContent: 'center',
                      },
                    ]
                  : { width: pageWidth }
              : [styles.trailingPage, { left: pageLeft, width: pageWidth }]
            : undefined
      }
    >
      {pageDock}
    </View>
  ) : null;
  const content = (
    <View
      pointerEvents="box-none"
      testID={
        singleRow
          ? 'navigation-bottom-single-row'
          : contextualFallback
            ? 'navigation-contextual-fallback-row'
            : undefined
      }
      style={
        status
          ? styles.statusHost
          : isRightRail
            ? styles.fill
            : singleRow && hasRootTabs
              ? [
                  styles.bottomRow,
                  (!page || centeredRoot) && styles.rootOnlyBottomRow,
                  centeredRoot === 'above' && { flexDirection: 'column' },
                ]
              : contextualFallback
                ? styles.contextualFallbackRow
                : undefined
      }
    >
      {contextualFallback || (singleRow && !hasRootTabs)
        ? [leading, page]
        : [page, leading]}
      {status ? (
        <Text
          accessibilityRole={status === 'unfit' ? 'alert' : 'progressbar'}
          style={[styles.statusText, isDark && styles.statusTextDark]}
        >
          {status === 'unfit'
            ? navigationText.hostStatus.unfit
            : navigationText.hostStatus.pending}
        </Text>
      ) : null}
    </View>
  );
  return (
    <View pointerEvents="box-none" style={styles.host}>
      {commitFallback}
      {safeAreaHandledByParent ? (
        <View
          pointerEvents="box-none"
          style={hostStyle}
          testID={isRightRail ? 'navigation-right-rail-host' : undefined}
        >
          {content}
        </View>
      ) : (
        <MeasuredSurfaceContent
          edges={isRightRail || keyboardVisible ? [] : ['bottom']}
          pointerEvents="box-none"
          style={hostStyle}
          testID={
            isRightRail
              ? 'navigation-right-rail-host'
              : 'navigation-action-bar-safe-area'
          }
        >
          {content}
        </MeasuredSurfaceContent>
      )}
    </View>
  );
}
