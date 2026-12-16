import { StyleSheet, useColorScheme, View } from 'react-native';
import type { NavigationGlassSurfaceProps } from './NavigationGlassSurface';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';

/** Shares the same React surface with fixtures that exercise fallback on iOS. */
export function NavigationGlassFallbackSurface({
  actions = [],
  clearChrome,
  children,
  layoutMode,
  style,
  testID,
}: NavigationGlassSurfaceProps) {
  const isDarkAppearance = useColorScheme() === 'dark';
  const hasRootTabs = actions.some(action => action.rootTab);
  // A side rail spans the window height beside the content. Its panel stays
  // clear so the shared title blur shows behind it; each rail control keeps
  // its own opaque surface.
  const sideRail = layoutMode === 'right' || layoutMode === 'left';
  return (
    <View
      pointerEvents={sideRail ? 'box-none' : undefined}
      style={[
        styles.fallback,
        isDarkAppearance && styles.darkFallback,
        clearChrome && styles.railFallback,
        hasRootTabs && styles.rootTabFallback,
        sideRail && styles.railFallback,
        style,
      ]}
      testID={testID}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: {
    // eslint-disable-next-line orot-design/no-raw-color-literals -- Non-glass navigation fallback keeps its own rail palette (#191f28 / #f7f8fa, 15.6:1) switched by useColorScheme; moving it to appColors is a visual change.
    backgroundColor: '#ffffff',
    borderRadius: appRadii.glass,
    paddingBottom: appSpacing.sm,
    paddingHorizontal: appSpacing.lg,
    paddingTop: appSpacing.sm,
  },
  rootTabFallback: { paddingBottom: appSpacing.xs, paddingTop: appSpacing.xs },
  // eslint-disable-next-line orot-design/no-raw-color-literals -- Non-glass navigation fallback keeps its own rail palette (#191f28 / #f7f8fa, 15.6:1) switched by useColorScheme; moving it to appColors is a visual change.
  darkFallback: { backgroundColor: '#191f28' },
  railFallback: { backgroundColor: 'transparent' },
});
