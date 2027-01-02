import {
  BaseNavigationContainer,
  StackActions,
  useNavigationContainerRef,
} from '@react-navigation/core';
import { createOrotNativeStackNavigator } from './OrotNativeStackNavigator';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import type { ReactNode } from 'react';
import type {
  NavigationController,
  NavigationRoute,
} from './navigationController';
import { appColors } from '../layout/appColors';
import NativeRouteScreen from './NativeRouteScreen';
import { fullScreenGestureForRoute } from './nativeMaterialBackPolicy';
import { useNativeRouteRemoval } from './useNativeRouteRemoval';
import { observeNavigationTest } from './navigationTestObservation';
import { useNavigationTestStateReader } from './useNavigationTestStateReader';
import {
  NativeRouteRegistryContext,
  type NativeRouteParamList,
  type NativeRouteRegistry,
} from './nativeRouteRegistry';

const Stack = createOrotNativeStackNavigator();

interface NativeRouteStackProps<Name extends string> {
  readonly controller: NavigationController<Name>;
  readonly routes: readonly NavigationRoute<Name>[];
  readonly isTransitioning: boolean;
  readonly reduceMotion: boolean;
  readonly requestBack?: () => Promise<boolean>;
  readonly canNativeGoBack: (routeKey: string) => boolean;
  readonly renderRoute: (route: NavigationRoute<Name>) => ReactNode;
  readonly onNativeRouteRemovalComplete?: (routeKey: string) => void;
}

/** Mirrors guarded routes into UIKit and applies the shared Reduce Motion setting. */
export function NativeRouteStack<Name extends string>({
  controller,
  routes,
  isTransitioning,
  reduceMotion,
  canNativeGoBack,
  requestBack = controller.requestBack,
  renderRoute,
  onNativeRouteRemovalComplete,
}: NativeRouteStackProps<Name>) {
  const navigationRef = useNavigationContainerRef<NativeRouteParamList>();
  const [ready, setReady] = useState(false);
  const [nativeRevision, setNativeRevision] = useState(0);
  const allowedNativeRemoval = useRef<string | null>(null);
  const initialRouteKey = useRef(routes[0]?.key);
  const {
    getNativeRouteKeys,
    markNativeTransitionComplete,
    requestRemovalSync,
    trackRemovedRoutes,
  } = useNativeRouteRemoval({
    navigationRef,
    routes,
    ready,
    nativeRevision,
    reduceMotion,
    onNativeRouteRemovalComplete,
  });
  const testStackID = useNavigationTestStateReader(
    controller,
    ready,
    getNativeRouteKeys,
  );

  const registry = useMemo<NativeRouteRegistry>(
    () => ({
      routes: routes as readonly NavigationRoute<string>[],
      isTransitioning,
      canNativeGoBack,
      prepareNativeBack: routeKey => {
        const current = controller.getSnapshot().routes;
        const permitted = canNativeGoBack(routeKey);
        allowedNativeRemoval.current = permitted ? routeKey : null;
        observeNavigationTest('beforeRemove-permission', {
          routeKey,
          permitted,
          allowance: allowedNativeRemoval.current,
          logicalKeys: current.map(item => item.key),
          nativeKeys: getNativeRouteKeys(),
        });
        // The controller already authorized a mirror-only removal if the route is absent.
        return permitted || !current.some(item => item.key === routeKey);
      },
      requestBack,
      renderRoute: route => renderRoute(route as NavigationRoute<Name>),
    }),
    [
      canNativeGoBack,
      controller,
      getNativeRouteKeys,
      isTransitioning,
      requestBack,
      renderRoute,
      routes,
    ],
  );

  useLayoutEffect(() => {
    if (!ready) return;
    const nativeKeys = getNativeRouteKeys();
    if (!nativeKeys?.length) return;
    const desiredKeys = routes.map(item => item.key);
    observeNavigationTest('layout-sync', {
      logicalKeys: desiredKeys,
      nativeKeys,
      allowance: allowedNativeRemoval.current,
    });
    trackRemovedRoutes(nativeKeys, desiredKeys);
    if (
      nativeKeys.length === desiredKeys.length &&
      nativeKeys.every((key, index) => key === desiredKeys[index])
    ) {
      return;
    }

    const prefixLength = Math.min(nativeKeys.length, desiredKeys.length);
    let sharedPrefix = 0;
    while (
      sharedPrefix < prefixLength &&
      nativeKeys[sharedPrefix] === desiredKeys[sharedPrefix]
    ) {
      sharedPrefix += 1;
    }

    if (
      sharedPrefix === nativeKeys.length &&
      desiredKeys.length > nativeKeys.length
    ) {
      const nextRoute = routes[nativeKeys.length];
      if (nextRoute) {
        navigationRef.dispatch(
          StackActions.push('scene', { routeKey: nextRoute.key }),
        );
      }
      return;
    }
    requestRemovalSync();
  }, [
    getNativeRouteKeys,
    navigationRef,
    nativeRevision,
    ready,
    requestRemovalSync,
    routes,
    trackRemovedRoutes,
  ]);

  return (
    <NativeRouteRegistryContext.Provider value={registry}>
      <BaseNavigationContainer
        ref={navigationRef}
        onReady={() => setReady(true)}
        onStateChange={() => {
          const current = controller.getSnapshot().routes;
          const nativeKeys = getNativeRouteKeys();
          const removed = current[current.length - 1];
          observeNavigationTest('state-change', {
            logicalKeys: current.map(item => item.key),
            nativeKeys,
            allowance: allowedNativeRemoval.current,
          });
          // Cancelled gestures keep native state intact. Reconcile only one matching tail removal.
          if (
            removed &&
            nativeKeys?.length === current.length - 1 &&
            nativeKeys.every((key, index) => key === current[index]?.key) &&
            allowedNativeRemoval.current === removed.key
          ) {
            const reconciled = controller.reconcileNativeBack(removed.key);
            observeNavigationTest('reconcile-native-back', {
              routeKey: removed.key,
              reconciled,
              logicalKeys: controller
                .getSnapshot()
                .routes.map(item => item.key),
            });
          }
          observeNavigationTest('allowance-clear', {
            allowance: allowedNativeRemoval.current,
          });
          allowedNativeRemoval.current = null;
          setNativeRevision(revision => revision + 1);
        }}
      >
        <Stack.Navigator
          screenListeners={({ route }) => ({
            transitionStart: event =>
              observeNavigationTest('transition-start', {
                routeKey: route.params?.routeKey ?? null,
                closing: event.data.closing,
              }),
            gestureCancel: () =>
              observeNavigationTest('gesture-cancel', {
                routeKey: route.params?.routeKey ?? null,
              }),
            transitionEnd: event => {
              const params = route.params as
                { readonly routeKey?: unknown } | undefined;
              const routeKey = params?.routeKey;
              if (typeof routeKey === 'string') {
                observeNavigationTest('transition-end', {
                  stackID: testStackID.current,
                  routeKey,
                  closing: event.data.closing,
                });
                // UIKit may report the revealed route as the completed side of a pop.
                markNativeTransitionComplete(routeKey, event.data.closing);
              }
            },
          })}
          screenOptions={{
            // UIKit reverses the horizontal push for Back and interactive pop; tab fades stay in the root scene.
            animation: reduceMotion ? 'none' : 'slide_from_right',
            animationDuration: 220,
            animationMatchesGesture: true,
            contentStyle: styles.content,
            // Retained routes must receive inactive updates so their portal rails unmount.
            freezeOnBlur: false,
            gestureEnabled: true,
            headerShown: false,
          }}
        >
          <Stack.Screen
            component={NativeRouteScreen}
            initialParams={{ routeKey: initialRouteKey.current ?? '' }}
            name="scene"
            options={({ route }) => ({
              fullScreenGestureEnabled: fullScreenGestureForRoute(
                routes.find(item => item.key === route.params.routeKey)?.name,
              ),
            })}
          />
        </Stack.Navigator>
      </BaseNavigationContainer>
    </NativeRouteRegistryContext.Provider>
  );
}

const styles = StyleSheet.create({
  content: { backgroundColor: appColors.background },
});
