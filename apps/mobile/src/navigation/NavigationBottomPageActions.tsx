import { navigationText } from '../i18n/navigation';
import { StyleSheet, View } from 'react-native';
import { NavigationActionButton } from './NavigationActionButton';
import type { NavigationSurface } from './NavigationActionBar';
import {
  navigationMoreDescriptor,
  pageActionDescriptor,
} from './navigationActionDescriptor';
import { settleNavigationRequest } from './nativeNavigationActions';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';
import { appSpacing } from '../layout/appSpacing';

/** The bottom planner owns visibility; this surface dispatches only its direct controls. */
export function NavigationBottomPageActions({
  actions,
  disabled,
  height,
  includeMore,
  isDarkAppearance,
  onMore,
  pageWidths,
  moreWidth,
  surface: Surface,
}: {
  actions: readonly NavigationRouteAction[];
  disabled: boolean;
  height: number;
  includeMore: boolean;
  isDarkAppearance: boolean;
  onMore: () => void;
  pageWidths?: readonly (number | undefined)[];
  moreWidth?: number;
  surface: NavigationSurface;
}) {
  const descriptors = actions.map((action, index) => ({
    ...pageActionDescriptor(action, disabled),
    layoutWidth: pageWidths?.[index],
  }));
  // The row ends with Delete in every state, so More stands before it.
  const moreIndex =
    actions.length - Number(actions.at(-1)?.destructive === true);
  if (includeMore)
    descriptors.splice(moreIndex, 0, {
      ...navigationMoreDescriptor(false),
      disabled,
      paused: disabled,
      layoutWidth: moreWidth,
    });
  const dispatch = (id: string) => {
    if (disabled) return;
    if (id === 'page:overflow') return onMore();
    const action = actions.find(item => `page:${item.id}` === id);
    if (action && !action.disabled)
      settleNavigationRequest(Promise.resolve(action.onPress()));
  };
  const button = (action: NavigationRouteAction) => (
    <NavigationActionButton
      clearChrome
      key={action.id}
      accessibilityHint={action.accessibilityHint}
      accessibilityLabel={action.accessibilityLabel}
      busy={action.busy}
      disabled={disabled || action.disabled === true}
      isDarkAppearance={isDarkAppearance}
      symbol={action.systemImageName}
      onPress={() => dispatch(`page:${action.id}`)}
      destructive={action.destructive === true}
      primary={action.emphasis !== 'secondary'}
      circular
      testID={action.testID}
    />
  );
  return (
    <Surface
      clearChrome
      actions={descriptors}
      layoutMode="bottom"
      bottomHeight={height}
      isPageDock
      onAction={({ nativeEvent }) => dispatch(nativeEvent.id)}
      testID="navigation-page-action-surface"
    >
      <View style={styles.actions}>
        {actions.slice(0, moreIndex).map(button)}
        {includeMore ? (
          <NavigationActionButton
            clearChrome
            accessibilityLabel={
              navigationText.navigationOverflow.accessibilityLabel
            }
            disabled={disabled}
            isDarkAppearance={isDarkAppearance}
            symbol="ellipsis"
            onPress={onMore}
            primary
            circular
            testID="navigation-page-action-overflow"
          />
        ) : null}
        {actions.slice(moreIndex).map(button)}
      </View>
    </Surface>
  );
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: appSpacing.sm,
  },
});
