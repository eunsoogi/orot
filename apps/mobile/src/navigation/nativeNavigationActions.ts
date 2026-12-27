import { navigationText } from '../i18n/navigation';
import type { NavigationPrimaryAction } from './NavigationActionBar';
import { rootTabItems } from './rootTabs';
import type { NavigationRootTabs } from './rootTabs';
import type { NavigationGlassActionEventHandler } from './NavigationGlassSurface';
import type { PausableNavigationAction } from './navigationActionDescriptor';
import type { NavigationRouteBackAction } from './useNavigationPrimaryAction';
import type {
  NavigationController,
  NavigationSnapshot,
} from './navigationController';

/** Convert existing route actions into UIKit items and preserve their JS handlers. */
export function createNativeNavigationBindings<Name extends string>({
  controller,
  snapshot,
  backDisabled,
  backPaused = false,
  primaryAction,
  routeBackAction,
  rootTabs,
}: {
  readonly controller: NavigationController<Name>;
  readonly snapshot: NavigationSnapshot<Name>;
  readonly backDisabled: boolean;
  /** Leaving is only blocked for a moment, so Back and the tabs keep their look. */
  readonly backPaused?: boolean;
  readonly primaryAction?: NavigationPrimaryAction;
  readonly routeBackAction?: NavigationRouteBackAction;
  readonly rootTabs?: NavigationRootTabs;
}): {
  readonly actions: readonly PausableNavigationAction[];
  readonly onAction: NavigationGlassActionEventHandler;
} {
  const actions: PausableNavigationAction[] = [];
  const paused = backDisabled && backPaused ? { paused: true } : {};
  // An in-route detail uses the same native Back item and takes precedence over stack navigation.
  if (snapshot.canGoBack || routeBackAction) {
    actions.push({
      id: 'back',
      label: navigationText.back.label,
      accessibilityLabel: navigationText.back.accessibilityLabel,
      testID: 'navigation-back',
      systemImageName: 'chevron.backward',
      disabled: backDisabled,
      ...paused,
    });
  }
  if (primaryAction) {
    actions.push({
      id: 'primary',
      label: primaryAction.label,
      accessibilityLabel: primaryAction.accessibilityLabel,
      testID: primaryAction.testID,
      disabled: backDisabled || primaryAction.disabled === true,
      primary: true,
    });
  }
  if (rootTabs) {
    rootTabItems.forEach(item =>
      actions.push({
        id: `tab-${item.id}`,
        label: item.label,
        accessibilityLabel: item.accessibilityLabel,
        testID: item.testID,
        systemImageName:
          rootTabs.activeTab === item.id
            ? item.selectedSystemImageName
            : item.systemImageName,
        disabled: backDisabled,
        ...paused,
        selected: rootTabs.activeTab === item.id,
        rootTab: true,
      }),
    );
  }

  const onAction: NavigationGlassActionEventHandler = ({ nativeEvent }) => {
    const live = controller.getSnapshot();
    if (live.currentRoute !== snapshot.currentRoute || live.isTransitioning)
      return;
    if (
      nativeEvent.id === 'back' &&
      (snapshot.canGoBack || routeBackAction) &&
      !backDisabled
    ) {
      settleNavigationRequest(
        routeBackAction
          ? Promise.resolve(routeBackAction.onPress())
          : controller.requestBack(),
      );
      return;
    }
    if (
      nativeEvent.id === 'primary' &&
      primaryAction &&
      !backDisabled &&
      !primaryAction.disabled
    ) {
      settleNavigationRequest(Promise.resolve(primaryAction.onPress()));
      return;
    }
    const tab = rootTabItems.find(item => `tab-${item.id}` === nativeEvent.id);
    if (tab && rootTabs && rootTabs.activeTab !== tab.id && !backDisabled) {
      settleNavigationRequest(
        controller.requestTabSwitch(() => rootTabs.onSelect(tab.id)),
      );
    }
  };

  return { actions, onAction };
}

export function settleNavigationRequest(request: Promise<unknown>): void {
  request.then(
    () => undefined,
    () => undefined,
  );
}
