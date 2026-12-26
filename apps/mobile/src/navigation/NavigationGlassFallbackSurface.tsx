import { useDirectActionPages } from './useDirectActionPages';
import {
  ScrollView,
  StyleSheet,
  useColorScheme,
  View,
  type NativeSyntheticEvent,
} from 'react-native';
import { GlassIconButton } from '../layout/GlassIconButton';
import type { NavigationGlassActionEvent } from './NavigationGlassSurface';
import { measuredRailControlHeight } from './navigationShortRailPlan';
import { NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING } from './navigationRootLayout';
import type { NavigationGlassSurfaceProps } from './NavigationGlassSurface';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { useMeasuredRailFallbackHost } from './useMeasuredRailFallbackHost';

/** Shares the same React surface with fixtures that exercise fallback on iOS. */
export function NavigationGlassFallbackSurface({
  actions = [],
  clearChrome,
  children,
  layoutMode,
  style,
  onAction,
  scrollRailPlan,
  shortRailMount,
  railActionOwner,
  testID,
}: NavigationGlassSurfaceProps & { readonly railActionOwner?: string }) {
  const isDarkAppearance = useColorScheme() === 'dark';
  const hasRootTabs = actions.some(action => action.rootTab);
  // A side rail spans the window height beside the content. Its panel stays
  // clear so the shared title blur shows behind it; each rail control keeps
  // its own opaque surface.
  const sideRail = layoutMode === 'right' || layoutMode === 'left';
  const local = useMeasuredRailFallbackHost(
    shortRailMount ? undefined : scrollRailPlan,
  );
  const measured = shortRailMount?.fallback ?? local;
  const page = useDirectActionPages({
    owner: scrollRailPlan?.owner ?? '',
    pages: scrollRailPlan?.pages ?? [],
    extent: scrollRailPlan?.clip.height ?? 1,
    horizontal: false,
    isCurrent: measured.isCurrent,
  });
  return (
    <View
      ref={measured.host}
      collapsable={!scrollRailPlan}
      onLayout={scrollRailPlan ? measured.measure : undefined}
      pointerEvents={sideRail ? 'box-none' : undefined}
      style={[
        styles.fallback,
        isDarkAppearance && styles.darkFallback,
        clearChrome && styles.railFallback,
        hasRootTabs && styles.rootTabFallback,
        sideRail && styles.railFallback,
        style,
        scrollRailPlan && styles.measuredHost,
      ]}
      testID={testID}
    >
      {scrollRailPlan
        ? measured.clip && (
            <ScrollView
              ref={page.scroll}
              contentOffset={page.initialOffset}
              pagingEnabled
              showsVerticalScrollIndicator={scrollRailPlan.pages.length > 1}
              bounces={false}
              scrollEventThrottle={16}
              style={[
                styles.measuredClip,
                {
                  start: measured.clip.x,
                  top: measured.clip.y,
                  width: measured.clip.width,
                  height: measured.clip.height,
                },
              ]}
              onScroll={page.onScroll}
              testID="navigation-short-rail"
            >
              {scrollRailPlan.pages.map((ids, pageIndex) => (
                <View
                  key={ids.join(':')}
                  style={{
                    height: scrollRailPlan.clip.height,
                    gap: NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
                  }}
                  pointerEvents={pageIndex === page.index ? 'auto' : 'none'}
                  accessibilityElementsHidden={pageIndex !== page.index}
                  importantForAccessibility={
                    pageIndex === page.index ? 'auto' : 'no-hide-descendants'
                  }
                >
                  {ids.map(id => {
                    const action = actions.find(item => item.id === id);
                    return action ? (
                      <GlassIconButton
                        key={id}
                        navigationAction={action}
                        accessibilityLabel={action.accessibilityLabel}
                        accessibilityHint={action.accessibilityHint}
                        accessibilityState={{
                          disabled: action.disabled,
                          busy: action.busy,
                          selected: action.selected,
                        }}
                        disabled={action.disabled || action.busy}
                        onPress={() => {
                          if (page.canActivate(pageIndex, id))
                            onAction?.({
                              nativeEvent: { id, railActionOwner },
                            } as NativeSyntheticEvent<NavigationGlassActionEvent>);
                        }}
                        symbolName={action.systemImageName ?? ''}
                        style={{
                          width: scrollRailPlan.clip.width,
                          height: measuredRailControlHeight(
                            action,
                            scrollRailPlan.clip.height,
                          ),
                        }}
                        testID={action.testID}
                      />
                    ) : null;
                  })}
                </View>
              ))}
            </ScrollView>
          )
        : children}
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
  measuredClip: { position: 'absolute', direction: 'ltr' },
  measuredHost: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0 },
  rootTabFallback: { paddingBottom: appSpacing.xs, paddingTop: appSpacing.xs },
  // eslint-disable-next-line orot-design/no-raw-color-literals -- Non-glass navigation fallback keeps its own rail palette (#191f28 / #f7f8fa, 15.6:1) switched by useColorScheme; moving it to appColors is a visual change.
  darkFallback: { backgroundColor: '#191f28' },
  railFallback: { backgroundColor: 'transparent' },
});
