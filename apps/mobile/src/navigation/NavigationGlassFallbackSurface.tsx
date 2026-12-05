import { StyleSheet, useColorScheme, View } from 'react-native';
import type { NavigationGlassSurfaceProps } from './NavigationGlassSurface';

/** Shares the same React surface with fixtures that exercise fallback on iOS. */
export function NavigationGlassFallbackSurface({
  actions = [],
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
      pointerEvents={layoutMode === 'right' ? 'box-none' : undefined}
      style={[
        styles.fallback,
        isDarkAppearance && styles.darkFallback,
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
    backgroundColor: '#ffffff',
    borderRadius: 28,
    paddingBottom: 8,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  rootTabFallback: { paddingBottom: 4, paddingTop: 4 },
  darkFallback: { backgroundColor: '#191f28' },
  railFallback: { backgroundColor: 'transparent' },
});
