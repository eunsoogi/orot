import { StyleSheet, View } from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import { NavigationActionButton } from './NavigationActionButton';
import { splitRailAnchors } from './navigationRailAnchorLayout';
import { NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING } from './navigationRootLayout';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';

/**
 * React page-action controls. On a split rail, top anchors follow the dock top and the
 * rest hold the dock bottom, mirroring the native flexible spacer between the two groups.
 */
export function NavigationPageActionButtons({
  actions,
  disabled,
  isDarkAppearance,
  onPress,
  rail,
}: {
  actions: readonly NavigationRouteAction[];
  disabled: boolean;
  isDarkAppearance: boolean;
  onPress: (id: string) => void;
  rail?: { top?: number; bottom?: number; right?: number; left?: number };
}) {
  const button = (action: NavigationRouteAction) => (
    <NavigationActionButton
      clearChrome
      accessibilityHint={action.accessibilityHint}
      accessibilityLabel={action.accessibilityLabel}
      busy={action.busy}
      destructive={action.destructive === true}
      disabled={disabled || action.disabled === true}
      isDarkAppearance={isDarkAppearance}
      key={action.id}
      symbol={action.systemImageName}
      onPress={() => onPress(action.id)}
      primary={action.emphasis !== 'secondary'}
      rail={rail !== undefined}
      testID={action.testID}
    />
  );
  if (!rail) return <View style={styles.actions}>{actions.map(button)}</View>;
  const { top, bottom } = splitRailAnchors(actions);
  const edge = { left: rail.left, right: rail.right };
  if (rail.bottom === undefined) {
    return (
      <View style={[styles.railActions, { top: rail.top, ...edge }]}>
        {[...top, ...bottom].map(button)}
      </View>
    );
  }
  return (
    <>
      {top.length > 0 && (
        <View style={[styles.railActions, { top: rail.top, ...edge }]}>
          {top.map(button)}
        </View>
      )}
      {bottom.length > 0 && (
        <View style={[styles.railActions, { bottom: rail.bottom, ...edge }]}>
          {bottom.map(button)}
        </View>
      )}
    </>
  );
}

/** Row and rail containers for the page action dock. */
const styles = StyleSheet.create({
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: appSpacing.sm,
  },
  railActions: {
    position: 'absolute',
    gap: NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
  },
});
