import { useCallback, useContext, useLayoutEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { NavigationRouteScrollView } from './NavigationRouteScrollView';
import {
  NavigationPrimaryActionContext,
  type NavigationPrimaryActionHost,
} from './useNavigationPrimaryAction';
import { NavigationLeaveStateRegistrationProvider } from './useNavigationLeaveStateRegistration';
import { createNavigationLeaveGuard } from './navigationLeaveGuard';
import { confirmNavigationLeave } from './navigationLeaveConfirmation';
import type {
  NavigationController,
  NavigationSnapshot,
  NavigationRoute,
} from './navigationController';
import {
  EdgeSwipeBackRegion,
  type EdgeSwipeRouteBack,
} from './EdgeSwipeBackRegion';
import { NavigationCompactChromeContext } from './NavigationTopChrome';
import { NavigationContentTransition } from './NavigationContentTransition';
import type {
  NavigationLeaveStateSource,
  NavigationRouteActions,
} from './NavigationRouteAdapter';
import type { NavigationRootTabs } from './rootTabs';

export interface NavigationRouteSceneProps<Name extends string> {
  readonly route: NavigationRoute<Name>;
  readonly controller: NavigationController<Name>;
  readonly snapshot: NavigationSnapshot<Name>;
  readonly scrollable: boolean;
  readonly childHandlesSafeArea: boolean;
  readonly escape?: () => void;
  readonly escapeDisabled?: boolean;
  readonly routeGesture?: EdgeSwipeRouteBack;
  readonly contentLayoutOwner: 'scene' | 'screen';
  readonly rootTabs?: NavigationRootTabs;
  readonly primaryActionHost: NavigationPrimaryActionHost | null;
  readonly registerLeaveStateForRoute: (
    routeKey: string,
    source: NavigationLeaveStateSource<Name>,
  ) => () => void;
  readonly leaveStateOwner: unknown;
  readonly getLeaveStateSource: (
    routeKey: string,
  ) => NavigationLeaveStateSource<Name> | undefined;
  readonly children: (actions: NavigationRouteActions<Name>) => ReactNode;
}

/** Binds retained route state, guarded actions, and root-tab content transitions. */
export function NavigationRouteScene<Name extends string>({
  route,
  controller,
  snapshot,
  scrollable,
  childHandlesSafeArea,
  escape,
  escapeDisabled,
  routeGesture,
  contentLayoutOwner,
  rootTabs,
  primaryActionHost,
  registerLeaveStateForRoute,
  getLeaveStateSource: getSource,
  leaveStateOwner,
  children,
}: NavigationRouteSceneProps<Name>) {
  // A stable route lookup reads the latest owner, without render-only guard churn.
  const getLeaveStateSource = useCallback(
    () => getSource(route.key),
    [getSource, route.key],
  );
  // Preserve source identity while an async leave confirmation checks for stale state.
  const registerLeaveState = useCallback(
    (source: NavigationLeaveStateSource<Name>) =>
      registerLeaveStateForRoute(route.key, source),
    [registerLeaveStateForRoute, route.key],
  );
  const actions = useMemo<NavigationRouteActions<Name>>(
    () => ({
      route,
      // Use the logical owner even before a native transition or React commit.
      ownership: {
        isCurrent: () => {
          const latest = controller.getSnapshot();
          return (
            !latest.isTransitioning && latest.currentRoute.key === route.key
          );
        },
        isRouteActive: () =>
          controller.getSnapshot().currentRoute.key === route.key,
        isRetained: () =>
          controller.getSnapshot().routes.some(item => item.key === route.key),
        subscribe: controller.subscribe,
      },
      onBack: controller.requestBack,
      onHome: controller.requestHome,
      push: controller.push,
      pushOwned: name => controller.pushOwned(route.key, name),
      replace: controller.replace,
      registerLeaveState,
    }),
    [controller, registerLeaveState, route],
  );
  const leaveGuard = useMemo(
    () =>
      createNavigationLeaveGuard<Name>({
        readState: () => {
          const source = getLeaveStateSource();
          if (!source) {
            throw new Error('The active route has no leave-state owner.');
          }
          return source.readState();
        },
        confirm: async request => {
          const source = getLeaveStateSource();
          if (!source) return false;
          const approved = await (source.confirm ?? confirmNavigationLeave)({
            ...request,
            ...(request.onExplicitDecline
              ? {
                  onExplicitDecline: () => {
                    if (getLeaveStateSource() === source)
                      request.onExplicitDecline?.();
                  },
                }
              : {}),
          });
          return approved && getLeaveStateSource() === source;
        },
        stopRecording: async () => {
          const source = getLeaveStateSource();
          if (!source?.stopRecording) {
            throw new Error('The active route cannot stop its recording.');
          }
          await source.stopRecording();
        },
      }),
    [getLeaveStateSource],
  );

  useLayoutEffect(
    () => controller.registerLeaveGuard(route.key, leaveGuard),
    [controller, leaveGuard, route.key, leaveStateOwner],
  );

  // Registering leave guards and rail actions updates the shell. Reuse its
  // unchanged subtree on those passes, but invalidate on every stack snapshot:
  // even a pending transition can change the authority read by a retained page.
  const routeContent = useMemo(
    () => (
      <NavigationLeaveStateRegistrationProvider
        registerLeaveState={registerLeaveState}
      >
        <NavigationPrimaryActionContext.Provider
          value={
            snapshot.currentRoute.key === route.key ? primaryActionHost : null
          }
        >
          {children(actions)}
        </NavigationPrimaryActionContext.Provider>
      </NavigationLeaveStateRegistrationProvider>
    ),
    [
      actions,
      children,
      primaryActionHost,
      registerLeaveState,
      route.key,
      snapshot,
    ],
  );
  // Screen-owned panels must measure the full usable lane without a scene-level width constraint.
  const adaptiveContent =
    contentLayoutOwner === 'scene' ? (
      <AdaptiveColumns
        active={snapshot.currentRoute.key === route.key}
        primary={routeContent}
        routeKey={route.key}
        testID={`navigation-route-columns-${route.key}`}
      />
    ) : (
      routeContent
    );
  const body = scrollable ? (
    <NavigationRouteScrollView
      key={`${route.key}:${rootTabs?.activeTab ?? ''}`}
      testID={route.name === 'schedule' ? 'calendar-screen' : undefined}
      pullToRefresh={
        route.name === 'generated-report-detail' ||
        route.name === 'saved-memory-detail' ||
        route.name === 'medical-document-detail'
      }
    >
      {adaptiveContent}
    </NavigationRouteScrollView>
  ) : (
    <View style={styles.fill}>{adaptiveContent}</View>
  );

  const { hideBack } = useContext(NavigationCompactChromeContext);
  const scene = (
    <View
      style={styles.fill}
      onAccessibilityEscape={escape}
      testID={`navigation-route-scene-${route.key}`}
    >
      <EdgeSwipeBackRegion
        routeBack={hideBack ? routeGesture : undefined}
        testID={
          hideBack && escape
            ? escapeDisabled
              ? 'navigation-compact-back-gesture-region-disabled'
              : 'navigation-compact-back-gesture-region'
            : undefined
        }
      >
        {childHandlesSafeArea ? (
          body
        ) : (
          <SafeAreaView edges={['top', 'right', 'left']} style={styles.fill}>
            {body}
          </SafeAreaView>
        )}
      </EdgeSwipeBackRegion>
    </View>
  );

  return rootTabs ? (
    <NavigationContentTransition
      transitionKey={rootTabs.contentKey ?? rootTabs.activeTab}
    >
      {scene}
    </NavigationContentTransition>
  ) : (
    scene
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
