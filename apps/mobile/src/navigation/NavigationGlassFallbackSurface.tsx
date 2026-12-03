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
  return (
    <View
      pointerEvents={layoutMode === 'right' ? 'box-none' : undefined}
      style={[
        styles.fallback,
        isDarkAppearance && styles.darkFallback,
        hasRootTabs && styles.rootTabFallback,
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
});
