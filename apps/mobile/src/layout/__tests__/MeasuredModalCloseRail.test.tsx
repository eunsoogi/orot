import { renderHook } from '@testing-library/react-native';
import {
  useNavigationGeometry,
  useNavigationWindowObservation,
} from '../../navigation/NavigationGeometryProvider';
import { createNavigationGeometrySnapshot } from '../../navigation/navigationGeometry';
import { leftSplitGeometry } from '../../navigation/testSupport/navigationSplitGeometry';
import {
  useMeasuredModalClosePlacement,
  useMeasuredModalPresentation,
} from '../MeasuredModalRail';

jest.mock('../../navigation/NavigationGeometryProvider');
jest.mock('../../navigation/MeasuredNavigationSurface', () => ({
  useMeasuredSurfaceInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

const left = {
  ...leftSplitGeometry,
  navigationSide: 'left' as const,
  navigationFrame: { x: 12, y: 10, width: 48, height: 250 },
};

let currentGeometry: ReturnType<typeof useNavigationGeometry>;
function observe(geometry: ReturnType<typeof useNavigationGeometry>) {
  currentGeometry = geometry;
  jest.mocked(useNavigationGeometry).mockReturnValue(geometry);
  jest.mocked(useNavigationWindowObservation).mockReturnValue({
    geometry,
    isReadingCurrent: reading => reading === currentGeometry,
  });
}

function host(payload: Parameters<typeof createNavigationGeometrySnapshot>[0]) {
  observe(createNavigationGeometrySnapshot(payload));
}

function useHost() {
  return {
    style: useMeasuredModalPresentation().modalProps.presentationStyle,
    rail: useMeasuredModalClosePlacement(8).rail,
  };
}

test('measured modal adopts its owned rail without changing UIKit style or jumping for keyboard', async () => {
  observe(null);
  const { result, rerender } = await renderHook(useHost);
  expect(result.current).toEqual({ style: 'pageSheet', rail: undefined });

  host({ ...left, viewportBounds: { x: 0, y: 0, width: 440, height: 665 } });
  await rerender(undefined);
  const baseline = result.current;
  expect(baseline).toMatchObject({
    style: 'pageSheet',
    rail: { rail: { side: 'left', edge: 12 }, content: { paddingLeft: 80 } },
  });
  host({
    ...left,
    viewportBounds: { x: 0, y: 0, width: 440, height: 310 },
    dockedKeyboardFrame: { x: 0, y: 310, width: 469, height: 359 },
  });
  await rerender(undefined);
  expect(result.current).toMatchObject({
    style: 'pageSheet',
    rail: {
      rail: { side: 'left', edge: 12, height: 310 },
      content: { paddingLeft: 80 },
    },
  });
});

test.each([
  [{ x: 20, y: 0, width: 420, height: 500 }, left.navigationFrame],
  [{ x: 0, y: 0, width: 440, height: 500 }, undefined],
] as const)(
  'rejects clipped, undersized or unmeasured axis %o',
  async (viewport, frame) => {
    host({ ...left, viewportBounds: viewport, navigationFrame: frame });
    const { result } = await renderHook(useHost);
    expect(result.current.rail).toBeUndefined();
  },
);

test('right rail uses the measured edge and declines a clipped host', async () => {
  const windowBounds = { x: 0, y: 0, width: 700, height: 466 };
  const right = {
    ...left,
    windowBounds,
    reservedRegions: [],
    navigationSide: 'right' as const,
    navigationFrame: { x: 640, y: 10, width: 48, height: 250 },
  };
  host({ ...right, viewportBounds: { ...windowBounds, height: 450 } });
  const { result, rerender } = await renderHook(useHost);
  const first = result.current.rail;
  expect(first?.rail).toMatchObject({ side: 'right', edge: 12 });
  host({ ...right, viewportBounds: { ...windowBounds, height: 260 } });
  await rerender(undefined);
  expect(result.current.rail?.rail).toMatchObject({
    side: 'right',
    edge: 12,
    height: 260,
  });
  host({ ...right, viewportBounds: { ...windowBounds, width: 680 } });
  await rerender(undefined);
  expect(result.current.rail).toBeUndefined();
});

test.each([350, 440])(
  'short contained sheet retains the physical rail at width %i',
  async width => {
    host({ ...left, viewportBounds: { x: 0, y: 0, width, height: 46 } });
    const { result } = await renderHook(useHost);
    expect(result.current.rail?.rail).toMatchObject({
      side: 'left',
      height: 46,
    });
  },
);
