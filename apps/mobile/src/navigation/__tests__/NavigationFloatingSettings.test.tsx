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
import { DietHomeHeader } from '../../diet/DietHomeHeader';
import { FloatingSettingsInsetContext } from '../../layout/floatingSettingsInset';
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
  navigationTopChromePlan,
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
      width: 44,
      height: 44,
      right: floatingSettingsTrailingGutter,
    });
    expect(screen.getByTestId('fixture-heading')).toHaveStyle({
      paddingEnd:
        floatingSettingsTarget +
        floatingSettingsGap +
        floatingSettingsTrailingGutter,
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

test('a camera in the gear lane moves it left; contextual actions keep their strip', () => {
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
  expect(navigationTopChromePlan(390, 0, true).height).toBe(0);
  expect(navigationTopChromePlan(390, 1, true).height).toBe(60);
});

test('Diet keeps visible Add, Export and selection actions clear of the gear', async () => {
  const add = jest.fn();
  const exportMeal = jest.fn();
  const select = jest.fn();
  const header = (selecting = false) => (
    <FloatingSettingsInsetContext.Provider value={60}>
      <DietHomeHeader
        busy={false}
        showsAdd={!selecting}
        showsExport={!selecting}
        onAdd={add}
        onExport={exportMeal}
        canExport
        selectionActions={
          selecting
            ? [
                {
                  id: 'finish-diet-selection',
                  label: '완료',
                  accessibilityLabel: '완료',
                  testID: 'fixture-diet-selection',
                  onPress: select,
                },
              ]
            : undefined
        }
      />
    </FloatingSettingsInsetContext.Provider>
  );
  const mounted = await render(header());
  const row = screen.getByTestId('diet-home-title-row');
  await fireEvent(row, 'layout', {
    nativeEvent: { layout: { x: 24, y: 24, width: 390, height: 44 } },
  });
  const actions = () => screen.getByTestId('diet-home-title-actions');
  expect(actions()).toHaveStyle({ end: 60, position: 'absolute' });
  for (const [id, press] of [
    ['diet-add', add],
    ['diet-export-select', exportMeal],
  ] as const) {
    const button = screen.getByTestId(id);
    expect(button).toHaveStyle({ width: 44, height: 44 });
    await fireEvent.press(button);
    expect(press).toHaveBeenCalledTimes(1);
  }
  await mounted.rerender(header(true));
  expect(actions()).toHaveStyle({ end: 60, position: 'absolute' });
  await fireEvent.press(screen.getByTestId('fixture-diet-selection'));
  expect(select).toHaveBeenCalledTimes(1);
});
