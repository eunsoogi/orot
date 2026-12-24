import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { PageHeading } from '../../layout/PageHeading';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';
import { createNavigationController } from '../navigationController';
import { createNavigationRootTabs } from '../rootTabs';
import { openGeometry } from '../testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../testSupport/navigationSplitGeometry';
import { createNavigationGeometrySnapshot } from '../navigationGeometry';
import { floatingSettingsOffset } from '../useCompactChromeGeometry';
import {
  floatingSettingsGap,
  floatingSettingsTarget,
  floatingSettingsTrailingGutter,
} from '../NavigationTopChrome';
import { useNavigationLeaveStateRegistration } from '../useNavigationLeaveStateRegistration';

function RouteBody({ tab }: { readonly tab: 'overview' | 'settings' }) {
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  return (
    <>
      <PageHeading testID="fixture-heading">
        {tab === 'settings' ? '설정' : '한눈에'}
      </PageHeading>
      <View testID="fixture-first-content" />
    </>
  );
}

test.each([
  ['compact', undefined],
  ['left', leftSplitGeometry],
  ['right', openGeometry],
] as const)(
  'floats the neutral gear without moving %s route content',
  async (side, geometry) => {
    const controller = createNavigationController('main');
    function App({ show }: { readonly show: boolean }) {
      const [tab, select] = useState<'overview' | 'settings'>('overview');
      return (
        <SafeAreaInsetsContext.Provider
          value={{ top: 59, bottom: 34, left: 0, right: 0 }}
        >
          <NavigationRouteAdapter
            controller={controller}
            compactChrome
            surface={NavigationGlassFallbackSurface}
            rootTabs={() =>
              show
                ? createNavigationRootTabs(tab, next => {
                    if (next === 'settings') select(next);
                  })
                : undefined
            }
          >
            {() => <RouteBody tab={tab} />}
          </NavigationRouteAdapter>
        </SafeAreaInsetsContext.Provider>
      );
    }
    const app = await render(<App show={false} />);
    if (geometry) {
      await fireEvent(
        screen.getByTestId('navigation-window-geometry-sensor', {
          includeHiddenElements: true,
        }),
        'geometryChange',
        { nativeEvent: { ...geometry, navigationSide: side } },
      );
    }
    const content = () =>
      StyleSheet.flatten(
        screen.getByTestId('navigation-content-region').props.style,
      );
    const original = content();
    expect(screen.queryByTestId('navigation-tab-settings')).toBeNull();
    await app.rerender(<App show />);
    expect(content()).toEqual(original);
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    expect(screen.getByTestId('navigation-floating-settings')).toHaveStyle({
      position: 'absolute',
      right: floatingSettingsTrailingGutter,
    });
    expect(screen.getByTestId('fixture-heading')).toHaveStyle({
      // The page gutter, where Settings ends too, is not counted a second time.
      paddingEnd: floatingSettingsTarget + floatingSettingsGap,
    });
    expect(screen.getByTestId('fixture-first-content')).toBeVisible();
    expect(screen.getAllByTestId('navigation-tab-settings')).toHaveLength(1);
    const gear = () => screen.getByTestId('navigation-tab-settings');
    expect(StyleSheet.flatten(gear().props.style)).toMatchObject({
      width: 44,
      height: 44,
    });
    expect(gear().props.navigationAction).toMatchObject({
      neutralSelection: true,
    });
    expect(gear()).not.toBeSelected();
    await fireEvent.press(screen.getByTestId('navigation-tab-settings'));
    await waitFor(() => expect(gear()).toBeSelected());
    expect(gear().props.navigationAction).toMatchObject({
      neutralSelection: true,
    });
    expect(screen.getByTestId('fixture-heading')).toHaveTextContent('설정');
    expect(content()).toEqual(original);
  },
);

test('a camera in the gear lane moves it left, not down', () => {
  const geometry = createNavigationGeometrySnapshot({
    ...openGeometry,
    windowBounds: { x: 0, y: 0, width: 390, height: 700 },
    safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
    reservedRegions: [
      {
        id: 'camera',
        kind: 'occlusion',
        isActive: true,
        frame: { x: 345, y: 0, width: 45, height: 44 },
        margins: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    ],
  })!;
  const lane = { x: 0, y: 0, width: 390, height: 700 };
  expect(floatingSettingsOffset(lane, geometry)).toBe(
    45 + floatingSettingsGap - floatingSettingsTrailingGutter,
  );
  expect(floatingSettingsOffset(lane, geometry, 56)).toBe(0);
});
