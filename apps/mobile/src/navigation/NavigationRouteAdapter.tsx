import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  createNativeRemovalView,
  NativeRemovalViewContext,
} from './navigationNativeRemovalView';
import { NavigationViewport } from './NavigationViewport';
import {
  useCompactRouteChrome,
  readNavigationLeaveDisabled,
  readNavigationLeavePaused,
} from './useCompactRouteChrome';
import { NavigationActionBar } from './NavigationActionBar';
import type {
  NavigationController,
  NavigationRoute,
} from './navigationController';
import type {
  NavigationLeaveStateSource,
  NavigationRouteActions,
} from './navigationRouteContracts';
export type {
  NavigationLeaveStateSource,
  NavigationRouteActions,
} from './navigationRouteContracts';
import type { NavigationSurface } from './NavigationActionBar';
import type { NavigationPrimaryAction } from './NavigationActionBar';
import type { NavigationRootTabs } from './rootTabs';
import { useNavigationSnapshot } from './useNavigationSnapshot';
import { useNavigationEntryAvailability } from './useNavigationEntryAvailability';
import { useRegisteredLeaveStates } from './useRegisteredLeaveStates';
import { useNavigationPrimaryActionHost } from './useNavigationPrimaryAction';
import { NativeRouteStack } from './NativeRouteStack';
import { NavigationRouteScene } from './NavigationRouteScene';
import { navigationRouteAdapterStyles as styles } from './navigationRouteAdapterStyles';
import { canNativeCompactRouteGoBack } from './navigationCompactBack';
import { NavigationGeometryProvider } from './NavigationGeometryProvider';
import {
  DockedKeyboardContext,
  useDockedKeyboardPadding,
} from './useDockedKeyboardPadding';
import {
  NavigationMotionContext,
  useNavigationReduceMotion,
} from './NavigationMotionContext';
import type { NavigationRouteLayoutPolicy } from './appContentLayoutPolicy';

export interface NavigationRouteAdapterProps<Name extends string> {
  readonly controller: NavigationController<Name>;
  readonly compactChrome?: boolean;
  readonly leaveState?: NavigationLeaveStateSource<Name>;
  readonly children: (actions: NavigationRouteActions<Name>) => ReactNode;
  readonly scrollable?: boolean | ((route: NavigationRoute<Name>) => boolean);
  readonly primaryAction?: NavigationPrimaryAction;
  readonly contentSafeAreaHandledByChild?:
    boolean | ((route: NavigationRoute<Name>) => boolean);
  readonly contentLayoutOwner?: NavigationRouteLayoutPolicy<Name>;
  readonly surface?: NavigationSurface;
  readonly rootTabs?:
    | NavigationRootTabs
    | ((route: NavigationRoute<Name>) => NavigationRootTabs | undefined);
  readonly onNativeRouteRemovalComplete?: (routeKey: string) => void;
}
export function NavigationRouteAdapter<Name extends string>({
  controller,
  compactChrome = false,
  leaveState,
  children,
  scrollable = false,
  primaryAction,
  contentSafeAreaHandledByChild = false,
  contentLayoutOwner = 'scene',
  surface,
  rootTabs,
  onNativeRouteRemovalComplete,
}: NavigationRouteAdapterProps<Name>) {
  const removalView = useMemo(createNativeRemovalView, [controller]);
  useEffect(() => () => removalView.clear(), [removalView]);
  const completeRemoval = useCallback(
    (routeKey: string) => {
      removalView.complete(routeKey);
      onNativeRouteRemovalComplete?.(routeKey);
    },
    [removalView, onNativeRouteRemovalComplete],
  );
  const snapshot = useNavigationSnapshot(controller);
  const reduceMotion = useNavigationReduceMotion();
  const primary = useNavigationPrimaryActionHost(snapshot.currentRoute.key);
  const { getLeaveStateSource, getLeaveStateOwner, registerLeaveState } =
    useRegisteredLeaveStates(controller, leaveState);
  useNavigationEntryAvailability(
    controller,
    snapshot.currentRoute.key,
    getLeaveStateSource,
  );
  const activeLeaveDisabled = readNavigationLeaveDisabled(
    snapshot.isTransitioning,
    getLeaveStateSource(snapshot.currentRoute.key),
  );
  const activeLeavePaused = readNavigationLeavePaused(
    getLeaveStateSource(snapshot.currentRoute.key),
  );
  const readLeaveDisabled = useCallback(() => {
    const current = controller.getSnapshot();
    return readNavigationLeaveDisabled(
      current.isTransitioning,
      getLeaveStateSource(current.currentRoute.key),
    );
  }, [controller, getLeaveStateSource]);
  const chrome = useCompactRouteChrome({
    controller,
    snapshot,
    enabled: compactChrome,
    primary,
    primaryAction,
    leaveDisabled: activeLeaveDisabled,
    leavePaused: activeLeavePaused,
    readLeaveDisabled,
  });
  const canNativeGoBack = (routeKey: string) =>
    canNativeCompactRouteGoBack(
      routeKey,
      snapshot,
      chrome.ownsRouteBack,
      getLeaveStateSource,
    );
  const renderRoute = useCallback(
    (route: NavigationRoute<Name>) => {
      const active = route.key === snapshot.currentRoute.key;
      const routeIsScrollable =
        typeof scrollable === 'function' ? scrollable(route) : scrollable;
      const routeHandlesSafeArea =
        typeof contentSafeAreaHandledByChild === 'function'
          ? contentSafeAreaHandledByChild(route)
          : contentSafeAreaHandledByChild;
      const routeRootTabs =
        typeof rootTabs === 'function' ? rootTabs(route) : rootTabs;
      const layoutOwner =
        typeof contentLayoutOwner === 'function'
          ? contentLayoutOwner(route, routeRootTabs)
          : contentLayoutOwner;
      return (
        <NavigationViewport
          active={active}
          compact={active ? chrome.forTabs(routeRootTabs) : undefined}
          childHandlesSafeArea
          actionBar={
            active ? (
              <NavigationActionBar
                controller={controller}
                leaveDisabled={activeLeaveDisabled}
                leavePaused={activeLeavePaused}
                pageActions={primary.actions}
                routeBackAction={primary.routeBackAction}
                primaryAction={
                  primary.actions.length ? undefined : primaryAction
                }
                routeKey={route.key}
                rootTabs={routeRootTabs}
                surface={surface}
              />
            ) : null
          }
        >
          <NavigationRouteScene
            snapshot={snapshot}
            childHandlesSafeArea={routeHandlesSafeArea}
            controller={controller}
            escape={active ? chrome.escape : undefined}
            routeGesture={active ? chrome.routeGesture : undefined}
            escapeDisabled={activeLeaveDisabled}
            getLeaveStateSource={getLeaveStateSource}
            leaveStateOwner={getLeaveStateOwner(route.key)}
            key={route.key}
            primaryActionHost={primary.host}
            registerLeaveStateForRoute={registerLeaveState}
            rootTabs={routeRootTabs}
            route={route}
            scrollable={routeIsScrollable}
            contentLayoutOwner={layoutOwner}
          >
            {children}
          </NavigationRouteScene>
        </NavigationViewport>
      );
    },
    [
      children,
      chrome,
      contentSafeAreaHandledByChild,
      contentLayoutOwner,
      controller,
      getLeaveStateSource,
      getLeaveStateOwner,
      primary.host,
      primary.actions,
      primary.routeBackAction,
      registerLeaveState,
      rootTabs,
      scrollable,
      snapshot,
      activeLeaveDisabled,
      activeLeavePaused,
      primaryAction,
      surface,
    ],
  );
  const keyboard = useDockedKeyboardPadding();
  return (
    <NavigationMotionContext.Provider value={reduceMotion}>
      <SafeAreaProvider style={styles.fill}>
        <NavigationGeometryProvider>
          {/* Docked keyboard clearance for every route. Unlike the stock
              KeyboardAvoidingView it ignores the empty frames a return from
              the app switcher can report, which would otherwise pad every
              route out of view and leave a black screen. */}
          <DockedKeyboardContext.Provider value={keyboard.keyboard}>
            <View
              onLayout={keyboard.onLayout}
              style={[styles.fill, { paddingBottom: keyboard.paddingBottom }]}
              testID="navigation-keyboard-avoiding-root"
            >
              <NativeRemovalViewContext.Provider value={removalView}>
                <NativeRouteStack
                  controller={controller}
                  canNativeGoBack={canNativeGoBack}
                  requestBack={chrome.requestBack}
                  isTransitioning={snapshot.isTransitioning}
                  reduceMotion={reduceMotion}
                  renderRoute={renderRoute}
                  routes={snapshot.routes}
                  onNativeRouteRemovalComplete={completeRemoval}
                />
              </NativeRemovalViewContext.Provider>
            </View>
          </DockedKeyboardContext.Provider>
        </NavigationGeometryProvider>
      </SafeAreaProvider>
    </NavigationMotionContext.Provider>
  );
}
