import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { NavigationRoute } from './navigationController';
import { NavigationRouteScrollView } from './NavigationRouteScrollView';
import { NAVIGATION_CONTENT_GAP } from './navigationLayout';
import { useNavigationOcclusion } from './useNavigationContentInset';

/** Keep one route scroll host. Saved-report actions must stay within the
 * unobstructed viewport, not merely scroll past the standalone bottom Back. */
export function NavigationRouteSceneBody({
  route,
  activeTab,
  scrollable,
  children,
}: {
  readonly route: NavigationRoute<string>;
  readonly activeTab?: string;
  readonly scrollable: boolean;
  readonly children: ReactNode;
}) {
  const { placement, scrollContentInsets } = useNavigationOcclusion();
  if (!scrollable) return <View style={styles.fill}>{children}</View>;

  const savedReport = route.name === 'generated-report-detail';
  const reserveBack = savedReport && placement === 'bottom';
  const scroll = (
    <NavigationRouteScrollView
      key={`${route.key}:${activeTab ?? ''}`}
      testID={route.name === 'schedule' ? 'calendar-screen' : undefined}
      pullToRefresh={
        savedReport ||
        route.name === 'saved-memory-detail' ||
        route.name === 'medical-document-detail'
      }
      ownedBottomGap={reserveBack ? NAVIGATION_CONTENT_GAP : undefined}
    >
      {children}
    </NavigationRouteScrollView>
  );
  if (!savedReport) return scroll;
  // The shell has already measured or reserved Back and the home area. Move
  // the actual clip boundary above that region without counting it twice.
  const backClearance = {
    marginBottom: reserveBack ? scrollContentInsets.bottom : 0,
  };
  return (
    <View
      style={[styles.fill, styles.clip, backClearance]}
      testID="navigation-saved-report-viewport"
    >
      {scroll}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  clip: { overflow: 'hidden' },
});
