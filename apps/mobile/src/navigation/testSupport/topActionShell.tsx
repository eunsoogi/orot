import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import {
  layoutScreen,
  type LayoutWindow,
} from '../../layout/testSupport/measuredLayout';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { NavigationRouteScrollView } from '../NavigationRouteScrollView';
import { createNavigationController } from '../navigationController';
import { createNavigationRootTabs } from '../rootTabs';

/** The windows of the issue: a phone, the narrowest phone and Duo in portrait. */
export const topActionWindows = {
  'iPhone 390': { width: 390, height: 844, top: 59, hasHinge: false },
  'iPhone 320': { width: 320, height: 693, top: 59, hasHinge: false },
  'Duo in portrait': { width: 669, height: 951, top: 82, hasHinge: true },
} as const;
export type TopActionWindow = keyof typeof topActionWindows;

/** The default text size, the smallest and the largest one. */
export type TopActionScale = 1 | 0.823 | 3.571;

type Receive = (x: number, y: number, width: number, height: number) => void;
type Rect = { x: number; y: number; width: number; height: number };

/** Mounts `children` in the real shell and reports the geometry of one window. */
export async function mountTopActionShell({
  on,
  fontScale = 1,
  settings,
  titleID,
  ownScroll = false,
  children,
}: {
  readonly on: TopActionWindow;
  readonly fontScale?: TopActionScale;
  /** A root screen has Settings on the line, a pushed one does not. */
  readonly settings: boolean;
  readonly titleID?: string;
  /** For a screen that brings its own scroll view. */
  readonly ownScroll?: boolean;
  readonly children: ReactNode;
}) {
  const { width, height, top, hasHinge } = topActionWindows[on];
  const safe = { top, right: 0, bottom: 34, left: 0 };
  const size = jest.spyOn(
    jest.requireActual('react-native'),
    'useWindowDimensions',
  );
  size.mockReturnValue({ width, height, fontScale, scale: 3 });
  const native = View as unknown as {
    prototype: { measureLayout(host: HostInstance, receive: Receive): void };
  };
  // UIKit measures the title where the layout engine of the app puts it.
  let window: LayoutWindow = { width, height, fontScale, safeTop: top };
  let title: Rect | undefined;
  jest
    .spyOn(native.prototype, 'measureLayout')
    .mockImplementation((_host, receive) => {
      if (title) receive(title.x, title.y, title.width, title.height);
    });
  const controller = createNavigationController<'main' | 'detail'>('main');
  if (!settings) controller.push('detail');
  const tabs = createNavigationRootTabs('diet', jest.fn());
  const tree = () => (
    <SafeAreaInsetsContext.Provider value={safe}>
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        rootTabs={route => (route.name === 'main' ? tabs : undefined)}
        surface={NavigationGlassFallbackSurface}
      >
        {({ route }) =>
          (route.name === 'main') !== settings ? null : ownScroll ? (
            children
          ) : (
            <NavigationRouteScrollView testID="top-action-scroll">
              {children}
            </NavigationRouteScrollView>
          )
        }
      </NavigationRouteAdapter>
    </SafeAreaInsetsContext.Provider>
  );
  const view = await render(tree());
  const each = async (
    testID: string,
    name: string,
    nativeEvent: Record<string, unknown>,
  ) => {
    for (const node of screen.queryAllByTestId(testID, {
      includeHiddenElements: true,
    }))
      await fireEvent(node, name, { nativeEvent });
  };
  const measure = async (
    next: { width: number; height: number } = { width, height },
    more: { camera?: Rect; dockedKeyboardFrame?: Rect; owner?: string } = {},
  ) => {
    await each('navigation-window-geometry-sensor', 'geometryChange', {
      windowObservationID: more.owner,
      hasHinge,
      windowBounds: { x: 0, y: 0, ...next },
      safeAreaInsets: safe,
      reservedRegionsSupported: true,
      reservedRegions: more.camera
        ? [
            {
              id: 'camera',
              kind: 'occlusion',
              isActive: true,
              frame: more.camera,
              margins: { top: 0, right: 0, bottom: 0, left: 0 },
            },
          ]
        : [],
      navigationSide: 'bottom',
      dockedKeyboardFrame: more.dockedKeyboardFrame,
    });
    await each('navigation-visible-viewport', 'layout', {
      layout: { x: 0, y: 0, ...next },
    });
    if (!titleID) return;
    title = layoutScreen(window).find(node => node.testID === titleID);
    await each(titleID, 'layout', { layout: { ...title } });
  };
  if (titleID) await screen.findByTestId(titleID);
  await measure();
  return {
    view,
    width,
    safe,
    measure,
    /** Everything on the screen, where the layout engine of the app puts it. */
    layout: () => layoutScreen(window),
    /** Rotates or resizes the window, or changes the text size. */
    async change(next: {
      width: number;
      height: number;
      fontScale?: TopActionScale;
    }) {
      const scale = next.fontScale ?? fontScale;
      window = { ...window, ...next, fontScale: scale };
      size.mockReturnValue({
        width: next.width,
        height: next.height,
        fontScale: scale,
        scale: 3,
      });
      await view.rerender(tree());
      await measure({ width: next.width, height: next.height });
    },
  };
}
