import {
  createNavigatorFactory,
  StackActions,
  StackRouter,
  useNavigationBuilder,
  usePreventRemoveContext,
  type DefaultNavigatorOptions,
  type NavigationProp,
  type ParamListBase,
  type RouteProp,
  type StackActionHelpers,
  type StackNavigationState,
  type StackRouterOptions,
  type TypedNavigator,
} from '@react-navigation/core';
import { useEffect, useState } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import {
  ScreenStack,
  ScreenStackItem,
  type ScreenProps,
} from 'react-native-screens';
import type { NativeRouteParamList } from './nativeRouteRegistry';

/** Only the app's existing hidden-header UIKit stack presentation options.
 * Core's official StackRouter still owns descriptor and native mirror state. */
type StackOptions = {
  animation?: ScreenProps['stackAnimation'];
  animationDuration?: number;
  animationMatchesGesture?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  freezeOnBlur?: boolean;
  gestureEnabled?: boolean;
  headerShown?: false;
  fullScreenGestureEnabled?: boolean;
};
type StackEvents = {
  transitionStart: { data: { closing: boolean } };
  transitionEnd: { data: { closing: boolean } };
  gestureCancel: { data: undefined };
};
type SceneNavigation = NavigationProp<
  NativeRouteParamList,
  'scene',
  undefined,
  StackNavigationState<NativeRouteParamList>,
  StackOptions,
  StackEvents
> &
  StackActionHelpers<NativeRouteParamList>;
export type OrotNativeRouteScreenProps = {
  navigation: SceneNavigation;
  route: RouteProp<NativeRouteParamList, 'scene'>;
};
type NavigatorOptions = DefaultNavigatorOptions<
  ParamListBase,
  string | undefined,
  StackNavigationState<ParamListBase>,
  StackOptions,
  StackEvents,
  NavigationProp<
    ParamListBase,
    keyof ParamListBase,
    string | undefined,
    StackNavigationState<ParamListBase>,
    StackOptions,
    StackEvents
  >
> &
  StackRouterOptions;

function useStack(props: NavigatorOptions) {
  return useNavigationBuilder<
    StackNavigationState<ParamListBase>,
    StackRouterOptions,
    StackActionHelpers<ParamListBase>,
    StackOptions,
    StackEvents
  >(StackRouter, props);
}
type StackPresentation = Pick<
  ReturnType<typeof useStack>,
  'state' | 'descriptors' | 'navigation'
>;

/** A physical dismissal must never be mistaken for authorized logical removal.
 * Keep the previous native-stack diagnostic if the core guard refused the event.
 * This does not grant permission to pop or repair an unobserved UIKit race. */
function usePhysicalDismissalObservation(state: StackPresentation['state']) {
  const [dismissedKey, setDismissedKey] = useState<string>();
  const remains = state.routes.some(route => route.key === dismissedKey);
  useEffect(() => {
    if (dismissedKey && remains) {
      console.error(
        'A native screen was dismissed but is still retained by the navigation guard.',
      );
    }
  }, [dismissedKey, remains]);
  return setDismissedKey;
}

/** Screens' tagged 4.31 library-author guide documents the exported native
 * cancellation callback, but labels it internal. This integration still needs
 * actual platform acceptance before replacing the supported native-stack. */
function OrotStackPresentation({
  state,
  descriptors,
  navigation,
}: StackPresentation) {
  const { preventedRoutes } = usePreventRemoveContext();
  const notePhysicalDismissal = usePhysicalDismissalObservation(state);
  return (
    <ScreenStack style={styles.fill}>
      {state.routes.map((route, index) => {
        const descriptor = descriptors[route.key]!;
        const options = descriptor.options;
        const transition = (
          type: 'transitionStart' | 'transitionEnd',
          closing: boolean,
        ) => navigation.emit({ type, target: route.key, data: { closing } });
        const requestPop: NonNullable<ScreenProps['onDismissed']> = event => {
          const current = navigation.getState();
          navigation.dispatch({
            ...StackActions.pop(event.nativeEvent.dismissCount),
            source: route.key,
            target: current.key,
          });
        };
        return (
          <ScreenStackItem
            key={route.key}
            screenId={route.key}
            activityState={2}
            aria-hidden={index !== state.index}
            style={StyleSheet.absoluteFill}
            stackPresentation="push"
            stackAnimation={options.animation}
            replaceAnimation="push"
            swipeDirection="horizontal"
            fullScreenSwipeShadowEnabled
            transitionDuration={options.animationDuration}
            customAnimationOnSwipe={options.animationMatchesGesture}
            fullScreenSwipeEnabled={options.fullScreenGestureEnabled}
            freezeOnBlur={options.freezeOnBlur}
            gestureEnabled={options.gestureEnabled}
            headerConfig={{ hidden: !options.headerShown }}
            contentStyle={options.contentStyle}
            preventNativeDismiss={preventedRoutes[route.key]?.preventRemove}
            onWillAppear={() => transition('transitionStart', false)}
            onWillDisappear={() => transition('transitionStart', true)}
            onAppear={() => transition('transitionEnd', false)}
            onDisappear={() => transition('transitionEnd', true)}
            onGestureCancel={() =>
              navigation.emit({ type: 'gestureCancel', target: route.key })
            }
            onDismissed={event => {
              const current = navigation.getState();
              if (
                current.routes
                  .slice(0, current.index + 1)
                  .some(entry => entry.key === route.key)
              ) {
                requestPop(event);
              }
              notePhysicalDismissal(route.key);
            }}
            onNativeDismissCancelled={requestPop}
          >
            {descriptor.render()}
          </ScreenStackItem>
        );
      })}
    </ScreenStack>
  );
}

function OrotNativeStackNavigator(props: NavigatorOptions) {
  const { state, descriptors, navigation, render } = useStack(props);
  return render(
    <OrotStackPresentation
      state={state}
      descriptors={descriptors}
      navigation={navigation}
    />,
  );
}

type OrotStackTypeBag = {
  ParamList: NativeRouteParamList;
  NavigatorID: undefined;
  State: StackNavigationState<NativeRouteParamList>;
  ScreenOptions: StackOptions;
  EventMap: StackEvents;
  NavigationList: { scene: SceneNavigation };
  Navigator: typeof OrotNativeStackNavigator;
};

export function createOrotNativeStackNavigator(): TypedNavigator<
  OrotStackTypeBag,
  undefined
> {
  return createNavigatorFactory(OrotNativeStackNavigator)();
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
