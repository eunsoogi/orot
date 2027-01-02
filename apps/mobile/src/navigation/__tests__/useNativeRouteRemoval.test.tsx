import { act, render, screen } from '@testing-library/react-native';
import {
  BaseNavigationContainer,
  createNavigationContainerRef,
  type NavigationContainerRefWithCurrent,
} from '@react-navigation/core';
import { Text } from 'react-native';
import { NativeRouteStack } from '../NativeRouteStack';
import { createOrotNativeStackNavigator } from '../OrotNativeStackNavigator';
import { createNavigationController } from '../navigationController';
import { useNavigationSnapshot } from '../useNavigationSnapshot';
import { useNativeRouteRemoval } from '../useNativeRouteRemoval';
import type { NavigationRoute } from '../navigationController';
import type { NativeRouteParamList } from '../nativeRouteRegistry';

const rootRoute: NavigationRoute<string> = { key: 'root', name: 'home' };
const childRoute: NavigationRoute<string> = {
  key: 'child',
  name: 'details',
};

describe('native route removal reconciliation', () => {
  it('does not report removal or dispatch a pop when a gesture returns to the same stack', async () => {
    const dispatch = jest.fn();
    const onRemovalComplete = jest.fn();
    const navigationRef = {
      dispatch,
      getRootState: () => ({
        routes: [rootRoute, childRoute].map(route => ({
          key: route.key,
          name: 'scene',
          params: { routeKey: route.key },
        })),
      }),
    } as unknown as NavigationContainerRefWithCurrent<NativeRouteParamList>;
    let actions: ReturnType<typeof useNativeRouteRemoval<string>> | undefined;
    function Probe() {
      actions = useNativeRouteRemoval({
        navigationRef,
        routes: [rootRoute, childRoute],
        ready: true,
        nativeRevision: 0,
        reduceMotion: false,
        onNativeRouteRemovalComplete: onRemovalComplete,
      });
      return null;
    }
    await render(<Probe />);
    await act(async () => {
      actions?.trackRemovedRoutes(['root', 'child'], ['root', 'child']);
      actions?.markNativeTransitionComplete('child', false);
    });
    expect(onRemovalComplete).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('keeps a completed pop pending until the latest logical and native stacks agree', async () => {
    const nativeKeys = { current: ['root', 'child'] as string[] };
    const navigationRef = {
      dispatch: jest.fn(),
      getRootState: () => ({
        routes: nativeKeys.current.map(routeKey => ({
          key: `native-${routeKey}`,
          name: 'scene',
          params: { routeKey },
        })),
      }),
    } as unknown as NavigationContainerRefWithCurrent<NativeRouteParamList>;
    const onRemovalComplete = jest.fn();
    let actions: ReturnType<typeof useNativeRouteRemoval<string>> | undefined;

    function Probe({
      nativeRevision,
      routes,
    }: {
      readonly nativeRevision: number;
      readonly routes: readonly NavigationRoute<string>[];
    }) {
      actions = useNativeRouteRemoval({
        navigationRef,
        nativeRevision,
        onNativeRouteRemovalComplete: onRemovalComplete,
        ready: true,
        reduceMotion: false,
        routes,
      });
      return null;
    }

    const view = await render(
      <Probe nativeRevision={0} routes={[rootRoute, childRoute]} />,
    );
    const staleTransitionListener = actions?.markNativeTransitionComplete;
    await view.rerender(<Probe nativeRevision={0} routes={[rootRoute]} />);
    await act(async () =>
      actions?.trackRemovedRoutes(['root', 'child'], ['root']),
    );

    // UIKit may report the revealed route before its native stack state update.
    await act(async () => staleTransitionListener?.('root', false));
    expect(onRemovalComplete).not.toHaveBeenCalled();

    nativeKeys.current = ['root'];
    await view.rerender(<Probe nativeRevision={1} routes={[rootRoute]} />);

    expect(onRemovalComplete).toHaveBeenCalledTimes(1);
    expect(onRemovalComplete).toHaveBeenCalledWith('child');
    await act(async () => actions?.markNativeTransitionComplete('root', false));
    expect(onRemovalComplete).toHaveBeenCalledTimes(1);
  });
});

// These host callbacks represent native events only. They do not prove that
// UIKit retained a physically dismissed view; the assertions cover JS authority.
function mountedNativeScreen(testID: string) {
  let node = screen.getByTestId(testID, { includeHiddenElements: true });
  while (node.parent && !('screenId' in node.props)) node = node.parent;
  expect(typeof node.props.screenId).toBe('string');
  return node;
}

test('a stale native dismissal cannot discard the live guarded core descriptor', async () => {
  const controller = createNavigationController<'home' | 'details'>('home');
  const child = controller.push('details')!;
  const root = controller.getSnapshot().routes[0]!;
  const guard = jest.fn(async () => false);
  controller.registerLeaveGuard(child.key, guard);
  let permitted = true;
  const removed = jest.fn();
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  function Probe() {
    const snapshot = useNavigationSnapshot(controller);
    return (
      <NativeRouteStack
        controller={controller}
        routes={snapshot.routes}
        isTransitioning={snapshot.isTransitioning}
        reduceMotion={false}
        canNativeGoBack={() => permitted}
        onNativeRouteRemovalComplete={removed}
        renderRoute={route => <Text testID={route.key}>{route.name}</Text>}
      />
    );
  }
  try {
    await render(<Probe />);
    const before = mountedNativeScreen(child.key);
    const coreDescriptorID = before.props.screenId;
    expect(before.props.preventNativeDismiss).not.toBe(true);

    // The live owner changes before a render can update the native flag.
    permitted = false;
    expect(before.props.preventNativeDismiss).not.toBe(true);
    await act(async () =>
      before.props.onDismissed({ nativeEvent: { dismissCount: 1 } }),
    );

    expect(controller.getSnapshot().routes.map(route => route.key)).toEqual([
      root.key,
      child.key,
    ]);
    expect(mountedNativeScreen(child.key).props.screenId).toBe(
      coreDescriptorID,
    );
    expect(guard).toHaveBeenCalledTimes(1);
    expect(removed).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/dismissed/));
  } finally {
    error.mockRestore();
  }
});

test('a native dismissal from a retained inactive tail does not dispatch a core pop', async () => {
  const Stack = createOrotNativeStackNavigator();
  const ref = createNavigationContainerRef<NativeRouteParamList>();
  function Content({ route }: { route: { params: { routeKey: string } } }) {
    return <Text testID={route.params.routeKey}>scene</Text>;
  }
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await render(
      <BaseNavigationContainer
        ref={ref}
        initialState={{
          index: 0,
          routes: [
            {
              name: 'scene',
              params: { routeKey: 'active' },
            },
            {
              name: 'scene',
              params: { routeKey: 'inactive' },
            },
          ],
        }}
      >
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="scene" component={Content} />
        </Stack.Navigator>
      </BaseNavigationContainer>,
    );
    // The official router normalizes partial initialization to the tail;
    // reset with its exact complete state to exercise its retained inactive entry.
    const state = ref.getRootState();
    if (!state) throw new Error('The mounted stack has no initial state.');
    const keys = state.routes.map(route => route.key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
    await act(async () => ref.resetRoot({ ...state, index: 0 }));
    expect(ref.getRootState()?.index).toBe(0);
    const inactive = mountedNativeScreen('inactive');
    expect(inactive.props.screenId).toBe(keys[1]);
    await act(async () =>
      inactive.props.onDismissed({ nativeEvent: { dismissCount: 1 } }),
    );
    expect(ref.getRootState()?.routes.map(route => route.key)).toEqual(keys);
    expect(ref.getRootState()?.index).toBe(0);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/dismissed/));
  } finally {
    error.mockRestore();
  }
});
