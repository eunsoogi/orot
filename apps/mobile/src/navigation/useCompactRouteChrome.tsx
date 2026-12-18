import { Platform, useWindowDimensions } from 'react-native';
import { useMemo } from 'react';
import type { NavigationPrimaryAction } from './NavigationActionBar';
import type {
  NavigationController,
  NavigationSnapshot,
} from './navigationController';
import { resetBackAfterEscape } from './navigationCompactBack';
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
    return {
      requestBack,
      ownsRouteBack: enabled && Boolean(routeBackAction),
      routeGesture:
        enabled && routeBackAction
          ? {
              owner: routeBackAction,
              available: () => isCurrent() && !readLeaveDisabled(),
              request: requestBack,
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
          backDisabled: snapshot.isTransitioning || leaveDisabled,
        });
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
          hasBack: snapshot.canGoBack || Boolean(routeBackAction),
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
