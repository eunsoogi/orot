import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet, View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { RouteLoadError } from '../../routes/RouteLoadError';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { createNavigationController } from '../navigationController';

const first = '32a417bb-b3b4-4d60-9171-94fad02ca3f1';
const replacement = '32a417bb-b3b4-4d60-9171-94fad02ca3f2';
const frame = { x: 0, y: 0, width: 390, height: 768 };
const safe = { top: 59, right: 0, bottom: 34, left: 0 };
const geometry = (windowObservationID: string) => ({
  windowObservationID,
  windowBounds: frame,
  viewportBounds: frame,
  safeAreaInsets: safe,
  reservedRegionsSupported: true,
  reservedRegions: [],
  hasHinge: false,
  navigationSide: 'bottom',
});
const title = { x: 20, y: 23, width: 145, height: 41 };
const band = { ...frame, height: 84 };
const hostedID = 'navigation-hosted-route-actions';
const retryID = 'route-load-retry';

type Receive = (x: number, y: number, width: number, height: number) => void;
function deferredMeasurement() {
  const waits: Receive[] = [];
  const NativeView = View as unknown as {
    prototype: {
      measureLayout(host: HostInstance, receive: Receive): void;
    };
  };
  const spy = jest
    .spyOn(NativeView.prototype, 'measureLayout')
    .mockImplementation((_host, receive) => {
      waits.push(receive);
    });
  return { waits, spy };
}

async function renderRoute(retry: () => void) {
  const controller = createNavigationController('feature');
  return render(
    <SafeAreaInsetsContext.Provider value={safe}>
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        surface={NavigationGlassFallbackSurface}
      >
        {() => (
          <RouteLoadError
            title="합성 화면"
            message="다시 불러올 수 있어요."
            onRetry={retry}
          />
        )}
      </NavigationRouteAdapter>
    </SafeAreaInsetsContext.Provider>,
  );
}

const sensor = () =>
  screen.getByTestId('navigation-window-geometry-sensor', {
    includeHiddenElements: true,
  });
function reportWindow(windowObservationID: string) {
  return fireEvent(sensor(), 'geometryChange', {
    nativeEvent: geometry(windowObservationID),
  });
}
function emitLayout(id: string, bounds: typeof frame) {
  return fireEvent(screen.getByTestId(id), 'layout', {
    nativeEvent: { layout: bounds },
  });
}
const readBand = () => emitLayout('navigation-registered-heading-band', band);
const readTitle = () =>
  emitLayout('navigation-registered-heading-title', title);
const complete = (receive?: Receive) => {
  if (!receive) throw new Error('No pending header measurement');
  return receive(band.x, band.y, band.width, band.height);
};
function hostedRetry() {
  return within(screen.getByTestId(hostedID)).getByTestId(retryID);
}

test('same-window readings retain one measured action, but an identical new window must measure its own title', async () => {
  const retry = jest.fn();
  const measured = deferredMeasurement();
  const view = await renderRoute(retry);
  try {
    await reportWindow(first);
    await emitLayout('navigation-visible-viewport', frame);
    await readBand();
    await readTitle();
    await act(() => complete(measured.waits.shift()));
    expect(hostedRetry()).toHaveStyle({ width: 44, height: 44 });
    const calls = measured.spy.mock.calls.length;
    await reportWindow(first);
    expect(measured.spy).toHaveBeenCalledTimes(calls);
    expect(hostedRetry()).toBeVisible();
    const oldPress = hostedRetry().props.onPress as () => void;
    const nativeGeometry = sensor().props.onGeometryChange as (
      event: object,
    ) => void;

    // The native observer changes the attachment synchronously. Let the old
    // UIWindow dispatch its queued target before React paints the new fallback.
    await act(() => {
      nativeGeometry({ nativeEvent: geometry(replacement) });
      oldPress();
    });
    expect(retry).not.toHaveBeenCalled();
    expect(screen.queryByTestId(hostedID)).toBeNull();
    expect(measured.spy).toHaveBeenCalledTimes(calls);
    expect(
      StyleSheet.flatten(
        screen.getByTestId('navigation-content-region').props.style,
      ).overflow,
    ).toBeUndefined();
    expect(screen.getAllByTestId(retryID)).toHaveLength(1);
    await fireEvent.press(screen.getByTestId(retryID));
    expect(retry).toHaveBeenCalledTimes(1);

    await readBand();
    expect(measured.spy).toHaveBeenCalledTimes(calls);
    await readTitle();
    expect(screen.queryByTestId(hostedID)).toBeNull();
    await act(() => complete(measured.waits.shift()));
    await fireEvent.press(hostedRetry());
    expect(retry).toHaveBeenCalledTimes(2);
    expect(screen.getAllByTestId('route-load-error-title')).toHaveLength(1);
  } finally {
    await view.unmount();
    measured.spy.mockRestore();
  }
});

test('a queued measurement or delayed title cannot revive a detached owner, even when its identifier returns', async () => {
  const retry = jest.fn();
  const measured = deferredMeasurement();
  const view = await renderRoute(retry);
  try {
    await reportWindow(first);
    await emitLayout('navigation-visible-viewport', frame);
    await readBand();
    await readTitle();
    const old = measured.waits.shift();
    const staleTitle = screen.getByTestId('navigation-registered-heading-title')
      .props.onLayout as (event: object) => void;
    const nativeGeometry = sensor().props.onGeometryChange as (
      event: object,
    ) => void;
    await act(() => {
      nativeGeometry({ nativeEvent: { windowDetached: first } });
      nativeGeometry({ nativeEvent: geometry(first) });
      staleTitle({ nativeEvent: { layout: title } });
      complete(old);
    });

    expect(screen.queryByTestId(hostedID)).toBeNull();
    expect(measured.waits).toHaveLength(0);
    expect(screen.getAllByTestId(retryID)).toHaveLength(1);
    await readBand();
    expect(measured.waits).toHaveLength(0);
    await readTitle();
    expect(measured.waits).toHaveLength(1);
    await act(() => complete(measured.waits.shift()));
    expect(hostedRetry()).toBeVisible();
    expect(retry).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    measured.spy.mockRestore();
  }
});
