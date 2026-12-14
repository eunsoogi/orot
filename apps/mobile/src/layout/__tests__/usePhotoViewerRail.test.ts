import { renderHook } from '@testing-library/react-native';
import {
  createNavigationGeometrySnapshot,
  type NavigationGeometryPayload,
} from '../../navigation/navigationGeometry';
import { useNavigationGeometry } from '../../navigation/NavigationGeometryProvider';
import { openGeometry } from '../../navigation/__fixtures__/navigationOpenGeometry';
import { leftSplitGeometry } from '../../navigation/__fixtures__/navigationSplitGeometry';
import { usePhotoViewerRail } from '../usePhotoViewerRail';

jest.mock('../../navigation/NavigationGeometryProvider', () => ({
  useNavigationGeometry: jest.fn(),
}));

const observedGeometry = jest.mocked(useNavigationGeometry);
const insets = { top: 0, bottom: 0 };
const getRail = async (payload: NavigationGeometryPayload, required = true) => {
  observedGeometry.mockReturnValue(createNavigationGeometrySnapshot(payload));
  const { result } = await renderHook(() =>
    usePhotoViewerRail(insets, required),
  );
  return result.current;
};

test('reuses the mounted right rail rather than re-centering a rounded modal', async () => {
  const window = openGeometry.windowBounds;
  const modal = {
    ...openGeometry,
    viewportBounds: { ...window, width: window.width - 0.5 },
  };
  expect((await getRail(modal, false))?.edge).toBeCloseTo(18);
  const mounted = await getRail({
    ...modal,
    navigationSide: 'right',
    navigationFrame: {
      x: window.x + window.width - 48 - 143 / 6,
      y: window.y + 128,
      width: 48,
      height: 300,
    },
  });
  expect(mounted?.side).toBe('right');
  expect(mounted?.edge).toBeCloseTo(143 / 6);
});

test('uses a left rail inset from the actual left edge without mirroring it twice', async () => {
  const mounted = await getRail({
    ...leftSplitGeometry,
    navigationSide: 'left',
    navigationFrame: {
      x: leftSplitGeometry.windowBounds.x + 107 / 6,
      y: 0,
      width: 48,
      height: 300,
    },
  });
  expect(mounted?.side).toBe('left');
  expect(mounted?.edge).toBeCloseTo(107 / 6);
});

test('stays compact when a required mounted axis is missing or the modal is contracted', async () => {
  expect(await getRail(openGeometry)).toBeUndefined();
  expect(
    await getRail({
      ...openGeometry,
      viewportBounds: { ...openGeometry.windowBounds, width: 600 },
      navigationSide: 'right',
      navigationFrame: { x: 879, y: 128, width: 48, height: 300 },
    }),
  ).toBeUndefined();
});
