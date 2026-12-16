import '../../../test-support/mocks/safeArea';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { DietHomeHeader } from '../../diet/DietHomeHeader';
import { RecordsHeading } from '../../routes/RecordsRouteEntries';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';
import { createNavigationController } from '../navigationController';
import { createNavigationRootTabs } from '../rootTabs';
import { openGeometry } from '../testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../testSupport/navigationSplitGeometry';
import {
  floatingSettingsGap,
  floatingSettingsTrailingGutter,
} from '../NavigationTopChrome';

type Measure = (
  ancestor: HostInstance,
  result: (x: number, y: number, width: number, height: number) => void,
) => void;

test.each([
  ['compact', undefined],
  ['compact reflow', undefined],
  ['left', leftSplitGeometry],
  ['right', openGeometry],
] as const)(
  'aligns the gear with rendered Diet and Records titles and keeps the hit target in %s',
  async (side, geometry) => {
    const native = View as unknown as { prototype: { measureLayout: Measure } };
    const report = jest.spyOn(native.prototype, 'measureLayout');
    const controller = createNavigationController<'root' | 'detail'>('root');
    function App({
      tab = 'diet',
      safeTop = 59,
      showTitle = true,
    }: {
      tab?: 'diet' | 'records';
      safeTop?: number;
      showTitle?: boolean;
    }) {
      return (
        <SafeAreaInsetsContext.Provider
          value={{ top: safeTop, bottom: 34, left: 0, right: 0 }}
        >
          <NavigationRouteAdapter
            controller={controller}
            compactChrome
            surface={NavigationGlassFallbackSurface}
            rootTabs={route =>
              route.name === 'root'
                ? createNavigationRootTabs(tab, () => {})
                : undefined
            }
          >
            {actions =>
              actions.route.name === 'detail' ? (
                <View testID="fixture-detail" />
              ) : !showTitle ? (
                <View />
              ) : tab === 'records' ? (
                <RecordsHeading />
              ) : (
                <DietHomeHeader
                  busy={false}
                  showsAdd
                  onAdd={() => {}}
                  showsExport
                  canExport
                  onExport={() => {}}
                />
              )
            }
          </NavigationRouteAdapter>
        </SafeAreaInsetsContext.Provider>
      );
    }
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      view = await render(<App />);
      if (geometry) {
        await fireEvent(
          screen.getByTestId('navigation-window-geometry-sensor', {
            includeHiddenElements: true,
          }),
          'geometryChange',
          { nativeEvent: { ...geometry, navigationSide: side } },
        );
      }
      const region = () =>
        StyleSheet.flatten(
          screen.getByTestId('navigation-content-region').props.style,
        );
      const original = region();
      const assertAlignment = async (id: string, height: number) => {
        const button = screen.getByTestId('navigation-floating-settings');
        const rootPosition = StyleSheet.flatten(
          button.parent?.parent?.props.style,
        );
        const titleY = rootPosition.top + 27;
        report.mockImplementation((_host, receive) =>
          receive(0, titleY, 180, height),
        );
        await fireEvent(screen.getByTestId(id), 'layout', {
          nativeEvent: { layout: { x: 0, y: 0, width: 180, height } },
        });
        expect(report).toHaveBeenCalled();
        const style = StyleSheet.flatten(button.props.style);
        expect(rootPosition.top + style.top + style.height / 2).toBe(
          titleY + height / 2,
        );
        expect(style.right).toBeGreaterThanOrEqual(
          floatingSettingsTrailingGutter,
        );
        expect(
          StyleSheet.flatten(button.parent?.props.style).minHeight,
        ).toBeGreaterThanOrEqual(style.top + style.height);
        expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
      };
      await assertAlignment('diet-title', 38);
      expect(region()).toEqual(original);
      if (side === 'compact reflow') {
        const pending: Parameters<Measure>[1][] = [];
        const top = () =>
          StyleSheet.flatten(
            screen.getByTestId('navigation-floating-settings').props.style,
          ).top;
        report.mockImplementation((_host, receive) => pending.push(receive));
        await fireEvent(screen.getByTestId('diet-title'), 'layout', {
          nativeEvent: { layout: { x: 0, y: 0, width: 180, height: 38 } },
        });
        expect(pending).toHaveLength(1);
        await fireEvent(
          screen.getByTestId('navigation-window-geometry-sensor', {
            includeHiddenElements: true,
          }),
          'geometryChange',
          {
            nativeEvent: {
              windowBounds: { x: 0, y: 0, width: 390, height: 750 },
              safeAreaInsets: { top: 82, bottom: 34, left: 0, right: 0 },
              reservedRegionsSupported: true,
              reservedRegions: [],
            },
          },
        );
        expect(top()).toBe(floatingSettingsGap);
        expect(pending).toHaveLength(2);
        const rootTop = StyleSheet.flatten(
          screen.getByTestId('navigation-floating-settings').parent?.parent
            ?.props.style,
        ).top;
        await act(async () => {
          pending[0](0, 130, 180, 42);
        });
        expect(top()).toBe(floatingSettingsGap);
        await act(async () => {
          pending[1](0, 130, 180, 42);
        });
        expect(top()).toBe(130 + 21 - rootTop - 22);
        await view.rerender(<App safeTop={82} showTitle={false} />);
        expect(top()).toBe(floatingSettingsGap);
      }
      await view.rerender(<App tab="records" />);
      await assertAlignment('records-title', 78);
      await act(async () => {
        void controller.push('detail');
      });
      expect(screen.getByTestId('fixture-detail')).toBeVisible();
      expect(screen.queryByTestId('navigation-floating-settings')).toBeNull();
    } finally {
      report.mockRestore();
      await view?.unmount();
    }
  },
);
