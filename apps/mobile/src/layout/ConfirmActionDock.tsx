import { StyleSheet, View, useColorScheme } from 'react-native';
import { NavigationActionButton } from '../navigation/NavigationActionButton';
import { NavigationGlassSurface } from '../navigation/NavigationGlassSurface';
import { NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING } from '../navigation/navigationRootLayout';
import { appSpacing } from './appSpacing';
import {
  modalGlassRailProps,
  type usePhotoViewerRail,
} from './usePhotoViewerRail';
import type { useModalRailActions } from './useModalRailActions';

/** The current sheet's existing side/bottom action surface, sharing its exact placement. */
export function ConfirmActionDock({
  rail,
  placement,
  dockTestID,
}: {
  readonly rail: ReturnType<typeof usePhotoViewerRail>;
  readonly placement: ReturnType<typeof useModalRailActions>;
  readonly dockTestID: string;
}) {
  const isDark = useColorScheme() === 'dark';
  return (
    <NavigationGlassSurface
      clearChrome={Boolean(rail)}
      actions={placement.actions}
      scrollRailPlan={placement.scrollRailPlan}
      shortRailMount={placement.shortRailMount}
      isPageDock
      {...modalGlassRailProps(rail)}
      onAction={({ nativeEvent }) => placement.activate(nativeEvent.id)}
      style={rail && [styles.railSurface, { width: rail.controlWidth }]}
      testID={dockTestID}
    >
      <View
        style={
          rail
            ? [
                styles.fallbackRail,
                {
                  paddingTop: rail.top,
                  ...(rail.side === 'left'
                    ? { paddingLeft: rail.edge }
                    : { paddingRight: rail.edge }),
                },
              ]
            : styles.fallbackDock
        }
      >
        {placement.actions.map(action => (
          <NavigationActionButton
            key={action.id}
            accessibilityLabel={action.accessibilityLabel}
            disabled={Boolean(action.disabled)}
            isDarkAppearance={isDark}
            onPress={() => placement.activate(action.id)}
            primary={action.primary}
            clearChrome={Boolean(rail)}
            circular={!rail}
            rail={Boolean(rail)}
            symbol={action.systemImageName}
            testID={action.testID}
          />
        ))}
      </View>
    </NavigationGlassSurface>
  );
}

const styles = StyleSheet.create({
  railSurface: { height: '100%', padding: 0 },
  fallbackRail: { gap: NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING },
  fallbackDock: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: appSpacing.md,
  },
});
