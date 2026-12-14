import { act, render, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Dimensions, StyleSheet, View } from 'react-native';
import type { ReactNode } from 'react';
import { NavigationActionBar } from '../NavigationActionBar';
import { createNavigationController } from '../navigationController';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

let mockBottomInset = 0;
let surfaceMountCount = 0;
let surfaceUnmountCount = 0;

jest.mock('react-native-safe-area-context', () => {
  const React = require('react') as typeof import('react');
  const { View: NativeView } =
    require('react-native') as typeof import('react-native');

  return {
    SafeAreaInsetsContext: React.createContext(null),
    SafeAreaView: ({
      children,
      style,
      testID,
    }: {
      children?: ReactNode;
      style?: object;
      testID?: string;
    }) => React.createElement(NativeView, { style, testID }, children),
  };
});

function FallbackSurface({
  children,
  testID,
}: {
  children: ReactNode;
  testID: string;
}) {
  return <View testID={testID}>{children}</View>;
}

function withSafeAreaInsets(children: ReactNode) {
  return (
    <SafeAreaInsetsContext.Provider
      value={{ top: 0, right: 0, bottom: mockBottomInset, left: 0 }}
    >
      {children}
    </SafeAreaInsetsContext.Provider>
  );
}

function TrackingSurface({
  children,
  testID,
}: {
  children: ReactNode;
  testID: string;
}) {
  useEffect(() => {
    surfaceMountCount += 1;
    return () => {
      surfaceUnmountCount += 1;
    };
  }, []);

  return <View testID={testID}>{children}</View>;
}

beforeEach(() => {
  mockBottomInset = 0;
  surfaceMountCount = 0;
  surfaceUnmountCount = 0;
});

it.each([
  { bottomInset: 0, expectedTranslation: 0 },
  { bottomInset: 34, expectedTranslation: 10 },
])(
  'limits root-tab overlap to the available inset (%p)',
  async ({ bottomInset, expectedTranslation }) => {
    mockBottomInset = bottomInset;
    const controller = createNavigationController<'home'>('home');
    await render(
      withSafeAreaInsets(
        <NavigationActionBar
          controller={controller}
          rootTabs={{ activeTab: 'overview', onSelect: jest.fn() }}
          surface={FallbackSurface}
        />,
      ),
    );

    const offsetContainer = screen.getByTestId(
      'navigation-bar-fallback',
    ).parent;
    expect(offsetContainer).not.toBeNull();
    expect(StyleSheet.flatten(offsetContainer!.props.style).transform).toEqual([
      { translateY: expectedTranslation },
    ]);
  },
);

it('does not reclaim the bottom inset while the keyboard is visible', async () => {
  mockBottomInset = 34;
  const controller = createNavigationController<'home'>('home');
  await render(
    withSafeAreaInsets(
      <NavigationActionBar
        controller={controller}
        rootTabs={{ activeTab: 'overview', onSelect: jest.fn() }}
        keyboardVisible
        surface={FallbackSurface}
      />,
    ),
  );

  const offsetContainer = screen.getByTestId('navigation-bar-fallback').parent;
  expect(offsetContainer).not.toBeNull();
  expect(StyleSheet.flatten(offsetContainer!.props.style)).toBeUndefined();
});

it('keeps the surface mounted across root, child, and keyboard inset changes', async () => {
  mockBottomInset = 34;
  const controller = createNavigationController<'home' | 'details'>('home');
  const rootTabs = { activeTab: 'overview' as const, onSelect: jest.fn() };
  const bar = (showRootTabs: boolean, keyboardVisible: boolean) =>
    withSafeAreaInsets(
      <NavigationActionBar
        controller={controller}
        keyboardVisible={keyboardVisible}
        rootTabs={showRootTabs ? rootTabs : undefined}
        surface={TrackingSurface}
      />,
    );
  const view = await render(bar(true, false));
  const translation = () => {
    const position = screen.getByTestId('navigation-bar-fallback').parent;
    expect(position).not.toBeNull();
    return StyleSheet.flatten(position!.props.style)?.transform;
  };

  expect(surfaceMountCount).toBe(1);
  expect(surfaceUnmountCount).toBe(0);
  expect(translation()).toEqual([{ translateY: 10 }]);

  await view.rerender(bar(true, true));
  expect(surfaceMountCount).toBe(1);
  expect(surfaceUnmountCount).toBe(0);
  expect(translation()).toBeUndefined();

  await view.rerender(bar(true, false));
  await act(async () => {
    controller.push('details');
  });
  await view.rerender(bar(false, false));
  expect(screen.getByTestId('navigation-back')).toBeVisible();
  expect(surfaceMountCount).toBe(1);
  expect(surfaceUnmountCount).toBe(0);
  expect(translation()).toBeUndefined();

  await act(async () => {
    controller.reconcileNativeBack(controller.getSnapshot().currentRoute.key);
    await view.rerender(bar(true, false));
  });
  expect(screen.getByTestId('navigation-tab-overview')).toBeVisible();
  expect(surfaceMountCount).toBe(1);
  expect(surfaceUnmountCount).toBe(0);
  expect(translation()).toEqual([{ translateY: 10 }]);
});
it.each([
  { width: 760, flexDirection: 'row-reverse' },
  { width: 466, flexDirection: 'column' },
  { width: 390, flexDirection: 'column' },
])(
  'keeps the same root-tab bottom inset with Diet actions at $width points',
  async ({ width, flexDirection }) => {
    const originalWindow = Dimensions.get('window');
    const originalScreen = Dimensions.get('screen');
    const metricsControl = globalThis as { __OROT_TEST_PAGE_METRICS__?: null };
    metricsControl.__OROT_TEST_PAGE_METRICS__ = null;
    mockBottomInset = 34;
    Dimensions.set({
      window: { ...originalWindow, width },
      screen: originalScreen,
    });
    try {
      const controller = createNavigationController<'home'>('home');
      const actions = ['add', 'export'].map(id => ({
        id,
        label: id,
        accessibilityLabel: id,
        testID: 'diet-' + id,
        onPress: jest.fn(),
      }));
      const bar = (activeTab: 'overview' | 'diet', keyboardVisible = false) =>
        withSafeAreaInsets(
          <NavigationActionBar
            controller={controller}
            rootTabs={{ activeTab, onSelect: jest.fn() }}
            pageActions={activeTab === 'diet' ? actions : []}
            keyboardVisible={keyboardVisible}
          />,
        );
      const surface = () =>
        screen.getByTestId('navigation-bar-native-surface', {
          includeHiddenElements: true,
        });
      const measure = async (pageWidths: number[] = []) =>
        act(async () =>
          surface().props.onPageMetrics({
            nativeEvent: {
              revision: surface().props.pageMetricsRequest.revision,
              width,
              widths: [48, 48, 56, 50, ...pageWidths, 48],
              heights: [52, 52, 52, 52, ...pageWidths.map(() => 48), 48],
            },
          }),
        );
      const position = () => {
        for (let node = surface().parent; node; node = node.parent) {
          const style = StyleSheet.flatten(node.props.style);
          if (style?.width === 268) return style;
        }
        throw new Error('Missing measured root capsule');
      };
      const view = await render(bar('overview'));
      await measure();
      const overview = position();
      expect(overview.transform).toEqual([{ translateY: 10 }]);
      await view.rerender(bar('diet'));
      await measure([48, 48]);
      expect(position()).toEqual(overview);
      expect(
        StyleSheet.flatten(
          screen.getByTestId('navigation-bottom-single-row').props.style,
        ).flexDirection,
      ).toBe(flexDirection);
      await view.rerender(bar('diet', true));
      expect(position().transform).toBeUndefined();
      mockBottomInset = 0;
      await view.rerender(bar('diet'));
      expect(position().transform).toEqual([{ translateY: 0 }]);
    } finally {
      await act(async () => {
        Dimensions.set({ window: originalWindow, screen: originalScreen });
      });
      delete metricsControl.__OROT_TEST_PAGE_METRICS__;
    }
  },
);
