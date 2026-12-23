import { Platform, useWindowDimensions } from 'react-native';
import { useMemo } from 'react';
import type { NavigationPrimaryAction } from './NavigationActionBar';
import type {
  NavigationController,
  NavigationSnapshot,
} from './navigationController';
import { resetBackAfterEscape } from './navigationCompactBack';
import { fullScreenGestureForRoute } from './nativeMaterialBackPolicy';
import {
  NavigationTopChrome,
  type NavigationCompactChrome,
} from './NavigationTopChrome';
import {
  createNativeNavigationBindings,
  settleNavigationRequest,
} from './nativeNavigationActions';
import type { NavigationRootTabs } from './rootTabs';
import type {
  NavigationRouteAction,
  NavigationRouteBackAction,
} from './useNavigationPrimaryAction';

export function useCompactRouteChrome<Name extends string>({
  controller,
  snapshot,
  enabled: requested,
  primary,
  primaryAction,
  leaveDisabled,
  leavePaused,
  readLeaveDisabled,
}: {
  controller: NavigationController<Name>;
  snapshot: NavigationSnapshot<Name>;
  enabled: boolean;
  primary: {
    actions: readonly NavigationRouteAction[];
    routeBackAction?: NavigationRouteBackAction;
  };
  primaryAction?: NavigationPrimaryAction;
  leaveDisabled: boolean;
  leavePaused: boolean;
  readLeaveDisabled: () => boolean;
}) {
  const { width } = useWindowDimensions();
  const enabled = requested && Platform.OS === 'ios' && !Platform.isPad;
  const { actions, routeBackAction } = primary;
  return useMemo(() => {
    const isCurrent = () => {
      const current = controller.getSnapshot();
      return (
        !current.isTransitioning &&
        current.currentRoute.key === snapshot.currentRoute.key
      );
    };
    const requestBack = async () => {
      if (!enabled || !routeBackAction) return controller.requestBack();
      if (!isCurrent() || readLeaveDisabled()) return false;
      await routeBackAction.onPress();
      return true;
    };
    const available = () => isCurrent() && !readLeaveDisabled();
    // Edge-only material stacks do not offer the usual native content swipe.
    // The scene installs this fallback only while its compact chrome hides Back.
    const libraryEdge =
      snapshot.canGoBack &&
      fullScreenGestureForRoute(snapshot.currentRoute.name) === false;
    const requestLibraryBack = async () =>
      available() && controller.getSnapshot().canGoBack
        ? controller.requestBack()
        : false;
    return {
      requestBack,
      // A stack edge fallback must not claim the in-place detail override or
      // prevent a legal UIKit pop. Both paths recheck the live top route.
      ownsRouteBack: enabled && Boolean(routeBackAction),
      routeGesture:
        enabled && (routeBackAction || libraryEdge)
          ? {
              owner: routeBackAction ?? snapshot.currentRoute,
              available,
              request: routeBackAction ? requestBack : requestLibraryBack,
              // A retained route object can reappear within one React batch.
              // Its controller's published snapshot cannot be reused.
              ...(!routeBackAction
                ? { readRouteEpoch: controller.getSnapshot }
                : {}),
            }
          : undefined,
      escape:
        enabled && (snapshot.canGoBack || routeBackAction)
          ? () => resetBackAfterEscape(requestBack, isCurrent, leaveDisabled)
          : undefined,
      forTabs(
        rootTabs: NavigationRootTabs | undefined,
      ): NavigationCompactChrome | undefined {
        if (!enabled) return;
        const pages = actions.length
          ? actions
          : primaryAction
            ? [{ ...primaryAction, id: 'primary' }]
            : [];
        const bindings = createNativeNavigationBindings({
          controller,
          snapshot,
          rootTabs,
          routeBackAction,
          backDisabled: snapshot.isTransitioning || leaveDisabled,
          backPaused: leavePaused,
        });
        const nativeBack = bindings.actions.find(
          action => action.id === 'back',
        );
        const settings = bindings.actions.find(
          action => action.id === 'tab-settings',
        );
        return {
          settings: Boolean(settings),
          settingsPageKey: rootTabs?.contentKey ?? rootTabs?.activeTab,
          headerOwner: JSON.stringify([
            snapshot.currentRoute.key,
            rootTabs?.contentKey ?? rootTabs?.activeTab,
          ]),
          pages,
          hasBack: Boolean(nativeBack),
          // A measured compact heading can own the same Back semantics; until
          // it fits, the native bar retains the original direct control.
          back: nativeBack
            ? {
                id: 'navigation-back',
                label: nativeBack.label,
                accessibilityLabel: nativeBack.accessibilityLabel,
                systemImageName: nativeBack.systemImageName,
                testID: nativeBack.testID,
                emphasis: 'secondary',
                disabled: nativeBack.disabled,
                onPress: () => (available() ? requestBack() : undefined),
              }
            : undefined,
          width,
          renderTop: (topPages, columns, settingsPlacement, hosted) => (
            <NavigationTopChrome
              actions={topPages}
              settings={settings}
              settingsPlacement={settingsPlacement}
              hosted={hosted}
              columns={columns}
              disabled={snapshot.isTransitioning}
              isCurrent={isCurrent}
              onSettings={() => {
                if (
                  !settings?.disabled &&
                  isCurrent() &&
                  rootTabs &&
                  rootTabs.activeTab !== 'settings'
                )
                  settleNavigationRequest(
                    controller.requestTabSwitch(() =>
                      rootTabs.onSelect('settings'),
                    ),
                  );
              }}
            />
          ),
        };
      },
    };
  }, [
    actions,
    controller,
    enabled,
    leaveDisabled,
    leavePaused,
    primaryAction,
    readLeaveDisabled,
    routeBackAction,
    snapshot,
    width,
  ]);
}

export function readNavigationLeaveDisabled(
  transitioning: boolean,
  source?: { readState(): { canLeave?: boolean } },
) {
  if (transitioning || !source) return true;
  try {
    return source.readState().canLeave === false;
  } catch {
    return true;
  }
}

/**
 * Tells a momentary block from a screen that refuses to be left. Transitions and
 * a screen without a known state only pause Back and the tabs; they keep their look.
 */
export function readNavigationLeavePaused(source?: {
  readState(): { canLeave?: boolean; leavePending?: boolean };
}) {
  if (!source) return true;
  try {
    const { canLeave, leavePending } = source.readState();
    return canLeave !== false || leavePending === true;
  } catch {
    // An unreadable owner keeps blocking, so the buttons must show it.
    return false;
  }
}
