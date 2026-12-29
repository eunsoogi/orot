import { act } from '@testing-library/react-native';
import * as routeScroll from '../../../navigation/NavigationRouteScrollView';
import * as measurement from '../overviewWidgetGridMeasurement';
import { measureRenderedMarker } from './overviewWidgetGestureFixture';

export function installOverviewWidgetViewport(width: number) {
  const dimensions = jest
    .spyOn(require('react-native'), 'useWindowDimensions')
    .mockReturnValue({ width, height: 800, scale: 3, fontScale: 1 });
  const content = {} as NonNullable<
    ReturnType<
      NonNullable<
        ReturnType<typeof routeScroll.useNavigationRouteScrollPosition>
      >['readViewport']
    >
  >['content'];
  const position = { height: 300, offset: 0 };
  const measured = jest
    .spyOn(measurement, 'measureOverviewWidgetGrid')
    .mockImplementation((host, cb) => {
      if (!measureRenderedMarker(host, cb, 0, -position.offset))
        cb(0, 0, width, host === content ? 800 : 360, 0, -position.offset);
    });
  const edge = jest.fn();
  const release = jest.fn();
  const paint = jest.fn();
  const scroll = jest
    .spyOn(routeScroll, 'useNavigationRouteScrollPosition')
    .mockReturnValue({
      readViewport: () => ({
        x: 0,
        y: 0,
        width,
        height: position.height,
        offset: position.offset,
        content,
      }),
      readOffset: () => position.offset,
      beginDragScroll: () => ({ edge, release, paint }),
    } as unknown as ReturnType<
      typeof routeScroll.useNavigationRouteScrollPosition
    >);
  const clock = installOverviewGestureClock();
  const tick = async () => {
    await clock.tick(0);
  };
  return {
    edge,
    release,
    paint,
    tick,
    position,
    get frame() {
      return clock.frame;
    },
    restore() {
      scroll.mockRestore();
      clock.restore();
      dimensions.mockRestore();
      measured.mockRestore();
    },
  };
}

/** One pending synthetic frame. A cancelled gesture cannot advance its old edge scroll. */
export function installOverviewGestureClock() {
  let frame: FrameRequestCallback | undefined;
  const raf = jest
    .spyOn(globalThis, 'requestAnimationFrame')
    .mockImplementation(callback => {
      frame = callback;
      return 1;
    });
  const cancelRaf = jest
    .spyOn(globalThis, 'cancelAnimationFrame')
    .mockImplementation(() => {
      frame = undefined;
    });
  return {
    get frame() {
      return frame;
    },
    async tick(time: number) {
      await act(async () => frame?.(time));
    },
    restore() {
      raf.mockRestore();
      cancelRaf.mockRestore();
    },
  };
}
