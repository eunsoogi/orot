import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { ConversationHistoryContent } from '../../ragConversation/ConversationHistoryScreen';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import {
  expectNoBand,
  shellTopFrames,
} from '../../layout/testSupport/topActionFrames';
import { RouteLoadError } from '../../routes/RouteLoadError';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { createNavigationController } from '../navigationController';
import { openGeometry } from '../testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../testSupport/navigationSplitGeometry';

const ordinaryGeometry = {
  hasHinge: false,
  windowBounds: { x: 0, y: 0, width: 390, height: 768 },
  safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
  reservedRegionsSupported: true,
  reservedRegions: [],
};

const region = () => screen.getByTestId('navigation-content-region');
const top = () => screen.getByTestId('navigation-top-chrome');
const upper = () => StyleSheet.flatten(region().props.style);

test('registered History + floats over its own scroll view while creating a conversation', async () => {
  const store = createConversationSessions();
  const controller = createNavigationController('conversation-history');
  try {
    await render(
      <SafeAreaInsetsContext.Provider
        value={{ top: 59, bottom: 34, left: 0, right: 0 }}
      >
        <NavigationRouteAdapter
          controller={controller}
          compactChrome
          surface={NavigationGlassFallbackSurface}
        >
          {() => (
            <ConversationHistoryContent store={store} onBack={jest.fn()} />
          )}
        </NavigationRouteAdapter>
      </SafeAreaInsetsContext.Provider>,
    );
    const page = await screen.findByTestId('conversation-history-page');
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      }),
      'geometryChange',
      { nativeEvent: ordinaryGeometry },
    );
    expectNoBand(59);
    expect(
      within(region()).queryByTestId('conversation-history-new'),
    ).toBeNull();
    expect(within(top()).getByTestId('conversation-history-new')).toHaveStyle({
      width: 44,
      height: 44,
    });
    const before = upper();
    const saved = store.getSnapshot().sessions.length;
    const active = store.getSnapshot().activeId;
    await fireEvent.scroll(page, {
      nativeEvent: { contentOffset: { x: 0, y: 220 } },
    });
    expect(upper()).toEqual(before);
    expect(screen.getAllByTestId('conversation-history-new')).toHaveLength(1);
    await fireEvent.press(
      within(top()).getByTestId('conversation-history-new'),
    );
    expect(store.getSnapshot().sessions).toHaveLength(saved + 1);
    await fireEvent(
      within(page).getByTestId('conversation-history-list'),
      'selectSession',
      { nativeEvent: { id: active } },
    );
    expect(store.getSnapshot().activeId).toBe(active);
    expect(screen.queryByTestId('navigation-tab-settings')).toBeNull();
  } finally {
    store.dispose();
  }
});

test.each([
  ['compact', ordinaryGeometry],
  ['duo wide without a sidebar', openGeometry],
  [
    'duo portrait',
    {
      ...ordinaryGeometry,
      hasHinge: true,
      windowBounds: { x: 0, y: 0, width: 765, height: 936 },
    },
  ],
  ['left', leftSplitGeometry],
  ['right', openGeometry],
] as const)(
  'a feature that failed to load keeps its height beside a top action: %s',
  async (mode, geometry) => {
    const retry = jest.fn();
    const controller = createNavigationController<'feature' | 'other'>(
      'feature',
    );
    await render(
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        surface={NavigationGlassFallbackSurface}
      >
        {({ route }) =>
          route.name === 'feature' ? (
            <RouteLoadError
              title="샘플 기능"
              message="다시 불러올 수 있어요."
              onRetry={retry}
            />
          ) : (
            <View testID="unrelated-route" />
          )
        }
      </NavigationRouteAdapter>,
    );
    if (geometry)
      await fireEvent(
        screen.getByTestId('navigation-window-geometry-sensor', {
          includeHiddenElements: true,
        }),
        'geometryChange',
        {
          nativeEvent: {
            ...geometry,
            navigationSide:
              mode === 'duo wide without a sidebar' ||
              mode === 'duo portrait' ||
              mode === 'compact'
                ? 'bottom'
                : mode,
            ...(mode === 'duo wide without a sidebar' && {
              systemTopBarFrame: { x: 0, y: 0, width: 951, height: 42 },
            }),
          },
        },
      );
    await screen.findByTestId('route-load-error-content');
    if (mode !== 'left' && mode !== 'right') {
      // An explicit native top system bar on wide Duo also confirms no sidebar.
      // The system's own bar, 42 pt high here, is above the page.
      expectNoBand(
        mode === 'duo wide without a sidebar'
          ? 42
          : geometry.safeAreaInsets.top,
      );
      expect(
        Object.values(shellTopFrames(geometry.windowBounds.width)),
      ).toHaveLength(1);
      expect(within(region()).queryByTestId('route-load-retry')).toBeNull();
      expect(within(top()).getByTestId('route-load-retry')).toBeVisible();
    } else {
      expect(upper().overflow).toBeUndefined();
      expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    }
    expect(screen.getAllByTestId('route-load-retry')).toHaveLength(1);
    await fireEvent.press(screen.getByTestId('route-load-retry'));
    expect(retry).toHaveBeenCalledTimes(1);
    await act(() => {
      controller.push('other');
    });
    expect(screen.getByTestId('unrelated-route')).toBeVisible();
    expect(screen.queryByTestId('route-load-retry')).toBeNull();
    expect(upper().overflow).toBeUndefined();
  },
);
