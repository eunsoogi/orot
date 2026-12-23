import '../../../test-support/mocks/safeArea';
import { requestSharedBack } from '../../../test-support/requestSharedBack';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { PageHeading } from '../../layout/PageHeading';
import { createNavigationController } from '../navigationController';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';
import { useNavigationRegisteredRouteHeading } from '../NavigationRegisteredRouteHeading';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { NavigationRouteScrollView } from '../NavigationRouteScrollView';
import { useNavigationRouteActions } from '../useNavigationRouteActions';

const safe = { top: 59, bottom: 34, left: 0, right: 0 };
const viewport = { x: 0, y: 0, width: 368, height: 800 };
const band = { x: 0, y: 0, width: 368, height: 80 };
const routeActions = ['save', 'share'].map(id => ({
  id,
  label: id,
  accessibilityLabel: id,
  testID: 'fixture-' + id,
  onPress: jest.fn(),
}));

function Reader() {
  useNavigationRouteActions(routeActions);
  const title = <PageHeading>합성 증거</PageHeading>;
  const hosted = useNavigationRegisteredRouteHeading(title, { gap: 14 });
  return <View testID="reader-body">{hosted ? null : title}</View>;
}

test.each([
  ['ordinary iPhone', false],
  ['Duo without a rail', true],
] as const)(
  '%s keeps the measured task pager and its own Back contract',
  async (_name, hasHinge) => {
    const controller = createNavigationController<'root' | 'detail'>('root');
    const prototype = (
      View as unknown as {
        prototype: {
          measureLayout: (
            root: HostInstance,
            accept: (
              x: number,
              y: number,
              width: number,
              height: number,
            ) => void,
          ) => void;
        };
      }
    ).prototype;
    const measure = jest
      .spyOn(prototype, 'measureLayout')
      .mockImplementation((_root, accept) =>
        accept(band.x, band.y, band.width, band.height),
      );
    const dispose = await render(
      <SafeAreaInsetsContext.Provider value={safe}>
        <NavigationRouteAdapter
          controller={controller}
          compactChrome
          surface={NavigationGlassFallbackSurface}
          leaveState={{
            readState: () => ({
              hasUnsavedChanges: false,
              isRecording: false,
              hasOngoingOperation: false,
              revision: 0,
              inputRevision: 0,
            }),
          }}
        >
          {({ route }) =>
            route.name === 'detail' ? (
              <NavigationRouteScrollView>
                <Reader />
              </NavigationRouteScrollView>
            ) : (
              <View testID="root" />
            )
          }
        </NavigationRouteAdapter>
      </SafeAreaInsetsContext.Provider>,
    );
    try {
      await act(async () => {
        controller.push('detail');
      });
      const sensor = screen
        .getAllByTestId('navigation-window-geometry-sensor', {
          includeHiddenElements: true,
        })
        .at(-1)!;
      await fireEvent(sensor, 'geometryChange', {
        nativeEvent: {
          windowBounds: viewport,
          viewportBounds: viewport,
          safeAreaInsets: safe,
          reservedRegionsSupported: true,
          reservedRegions: [],
          hasHinge,
        },
      });
      const visibleViewport = screen.getByTestId('navigation-visible-viewport');
      await fireEvent(visibleViewport, 'layout', {
        nativeEvent: { layout: viewport },
      });
      await fireEvent(
        screen.getByTestId('navigation-registered-heading-band'),
        'layout',
        { nativeEvent: { layout: band } },
      );
      const report = async (width: number) =>
        fireEvent(
          screen.getByTestId('navigation-registered-heading-title'),
          'layout',
          {
            nativeEvent: { layout: { x: 20, y: 24, width, height: 42 } },
          },
        );
      await report(100);
      const top = () => screen.getByTestId('navigation-hosted-route-actions');
      if (hasHinge) {
        expect(within(top()).getByTestId('navigation-back')).toHaveStyle({
          width: 44,
          height: 44,
        });
        expect(screen.getAllByTestId('navigation-back')).toHaveLength(1);
      } else {
        expect(screen.queryByTestId('navigation-back')).toBeNull();
        expect(
          screen.getByTestId('navigation-compact-back-gesture-region'),
        ).toBeVisible();
      }
      // Paging a long title never introduces a discrete ordinary-phone Back or
      // pages away the Duo's existing direct Back.
      await report(260);
      expect(within(top()).queryByTestId('navigation-back')).toBeNull();
      if (hasHinge)
        expect(screen.getAllByTestId('navigation-back')).toHaveLength(1);
      else expect(screen.queryByTestId('navigation-back')).toBeNull();
      expect(
        within(top()).getByTestId('navigation-floating-action-pages'),
      ).toBeVisible();
      await fireEvent.scroll(
        within(top()).getByTestId('navigation-floating-action-pages'),
        { nativeEvent: { contentOffset: { x: 44, y: 0 } } },
      );
      if (hasHinge) expect(screen.getByTestId('navigation-back')).toBeVisible();
      else expect(screen.queryByTestId('navigation-back')).toBeNull();
      await requestSharedBack();
      expect(controller.getSnapshot().currentRoute.name).toBe('root');
    } finally {
      measure.mockRestore();
      await dispose.unmount();
    }
  },
);
