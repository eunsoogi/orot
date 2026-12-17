import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import {
  BOTTOM_NAVIGATION_ROOT_LAYOUT,
  NavigationRootLayoutContext,
  type NavigationRootLayout,
} from '../../navigation/navigationRootLayout';
import { FullScreenPhotoViewer } from '../FullScreenPhotoViewer';
import { photoZoomCanvas } from '../PhotoZoomViewport';

let mockViewport = { width: 320, height: 640, fontScale: 1, scale: 2 };

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockViewport,
}));

const key = 'synthetic-photo-viewer';
const photoURI = 'file:///synthetic-admitted-photo.jpg';
const close = jest.fn();
const onError = jest.fn();

function present(
  layout: NavigationRootLayout = BOTTOM_NAVIGATION_ROOT_LAYOUT,
  remove?: () => void,
) {
  return (
    <NavigationRootLayoutContext.Provider value={layout}>
      <FullScreenPhotoViewer
        photoURI={photoURI}
        onClose={close}
        onError={onError}
        deletePhoto={
          remove ? { label: '이 사진 빼기', onPress: remove } : undefined
        }
        closeLabel="사진 닫기"
        imageLabel="합성 사진"
        testID={key}
      />
    </NavigationRootLayoutContext.Provider>
  );
}

const rail = (side: 'left' | 'right'): NavigationRootLayout => ({
  placement: 'right',
  reservedRightWidth: side === 'right' ? 72 : 0,
  reservedLeftWidth: side === 'left' ? 84 : 0,
  contentWidth: 700,
  railSide: side,
  railWidth: 48,
  railRightInset: 16,
  railTopInset: 40,
  railBottomInset: 20,
  windowHeight: 760,
  systemBottomInset: 20,
});
const geometryID = 'navigation-window-geometry-sensor';
function modalSensor() {
  return within(screen.getByTestId(key)).getByTestId(geometryID, {
    includeHiddenElements: true,
  });
}

function modalGeometry(side: 'left' | 'right' | 'compact') {
  return {
    windowBounds: {
      x: 0,
      y: 0,
      width: side === 'compact' ? 360 : 880,
      height: 760,
    },
    safeAreaInsets: {
      top: 34,
      right: 0,
      bottom: 16,
      left: side === 'left' ? 84 : 0,
    },
    reservedRegionsSupported: true,
    reservedRegions: [],
    hasHinge: side !== 'compact',
  };
}

async function observeModal(side: 'left' | 'right' | 'compact') {
  await fireEvent(modalSensor(), 'geometryChange', {
    nativeEvent: modalGeometry(side),
  });
}

function expectCloseOutsideZoom(
  mode: 'left' | 'right' | 'bottom' | 'top',
  count = 1,
) {
  const stage = screen.getByTestId(key + '-stage');
  const dock = screen.getByTestId(key + '-controls');
  expect(within(stage).queryByRole('button')).toBeNull();
  expect(dock).toHaveStyle({ position: 'absolute' });
  if (mode === 'top') expect(dock).toHaveProp('pointerEvents', 'box-none');
  expect(StyleSheet.flatten(stage.props.style).flex).toBe(1);
  const button = within(dock).getByRole('button', { name: '사진 닫기' });
  expect(screen.getAllByRole('button')).toHaveLength(count);
  if (mode !== 'top')
    expect(screen.getByTestId(key + '-close-surface')).toHaveProp(
      'layoutMode',
      mode,
    );
  expect(screen.getByTestId(key + '-zoom')).toHaveProp('maximumZoomScale', 4);
  expect(screen.getByTestId(key + '-image')).toHaveProp('resizeMode', 'cover');
  expect(screen.getByTestId(key + '-image')).toHaveProp('source', {
    uri: photoURI,
  });
  return button;
}

beforeEach(() => {
  mockViewport = { width: 320, height: 640, fontScale: 1, scale: 2 };
  close.mockClear();
  onError.mockClear();
});

test('compact Close is accessible in a separate dock; image and system events keep their owners', async () => {
  await render(present());
  const button = expectCloseOutsideZoom('top');
  expect(screen.getByTestId(key + '-controls')).not.toHaveStyle({ bottom: 0 });
  await fireEvent.press(button);
  expect(close).toHaveBeenCalledTimes(1);
  await fireEvent(screen.getByTestId(key), 'requestClose');
  expect(close).toHaveBeenCalledTimes(2);
  await fireEvent(screen.getByTestId(key + '-image'), 'error');
  expect(onError).toHaveBeenCalledTimes(1);
});

test.each(['left', 'right'] as const)(
  'wide uses the observed %s rail; shrinking keeps a reachable compact control',
  async side => {
    mockViewport = { width: 880, height: 760, fontScale: 2.8, scale: 2 };
    const view = await render(present(rail(side)));
    expectCloseOutsideZoom('top');
    await observeModal(side);
    expectCloseOutsideZoom(side);
    expect(screen.getByTestId(key + '-controls')).toHaveStyle({
      width: side === 'left' ? 84 : 72,
    });
    expect(screen.getByTestId(key + '-close-surface')).toHaveProp(
      'railTopInset',
      38,
    );
    mockViewport = { width: 360, height: 640, fontScale: 2.8, scale: 2 };
    await view.rerender(present(rail(side)));
    await observeModal('compact');
    await fireEvent.press(expectCloseOutsideZoom('top'));
    expect(close).toHaveBeenCalledTimes(1);
  },
);

test('shows cover without baking away the original edges', async () => {
  await render(present());
  const zoom = screen.getByTestId(key + '-zoom');
  await fireEvent(zoom, 'layout', {
    nativeEvent: { layout: { width: 320, height: 640 } },
  });
  await fireEvent(screen.getByTestId(key + '-image'), 'load', {
    nativeEvent: { source: { width: 1200, height: 600 } },
  });
  const measured = screen.getByTestId(key + '-zoom');
  expect(measured).toHaveProp('contentOffset', { x: 480, y: 0 });
  expect(measured).toHaveProp('minimumZoomScale', 0.25);
  expect(measured.props.contentContainerStyle).toEqual({
    width: 1280,
    height: 640,
  });
  const wideCanvas = photoZoomCanvas(
    { width: 880, height: 760 },
    { width: 400, height: 800 },
  );
  expect(wideCanvas?.width).toBeCloseTo(880);
  expect(wideCanvas?.height).toBeCloseTo(1760);
  expect(wideCanvas?.contentOffset.x).toBeCloseTo(0);
  expect(wideCanvas?.contentOffset.y).toBeCloseTo(500);
});

test('edit-authorized removal follows the side rail or compact top lane', async () => {
  const remove = jest.fn();
  mockViewport = { width: 880, height: 760, fontScale: 1, scale: 2 };
  const view = await render(present(rail('right'), remove));
  await observeModal('right');
  const dock = screen.getByTestId(key + '-close-surface');
  expect(dock.props.actions).toEqual([
    expect.objectContaining({ id: 'page:close-photo' }),
    expect.objectContaining({
      id: 'page:delete-photo',
      destructive: true,
      accessibilityLabel: '이 사진 빼기',
    }),
  ]);
  await fireEvent(dock, 'action', { nativeEvent: { id: 'page:delete-photo' } });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
  await view.rerender(present(rail('right')));
  const readOnly = screen.getByTestId(key + '-close-surface');
  expect(readOnly.props.actions).toHaveLength(1);
  await fireEvent(readOnly, 'action', {
    nativeEvent: { id: 'page:delete-photo' },
  });
  expect(remove).toHaveBeenCalledTimes(1);
  mockViewport = { width: 320, height: 640, fontScale: 1, scale: 2 };
  await view.rerender(present(rail('right'), remove));
  await observeModal('compact');
  expectCloseOutsideZoom('top', 2);
  await fireEvent.press(screen.getByTestId(key + '-delete'));
  expect(remove).toHaveBeenCalledTimes(2);
});
test('ignores geometry from beneath the modal and bootstraps before rail controls report a side', async () => {
  mockViewport = { width: 880, height: 760, fontScale: 1, scale: 2 };
  await render(
    <NavigationGeometryProvider>
      {present(rail('left'))}
    </NavigationGeometryProvider>,
  );
  const sensor = modalSensor();
  const parentSensor = screen
    .getAllByTestId(geometryID, { includeHiddenElements: true })
    .find(item => item !== sensor);
  if (!parentSensor) throw new Error('Missing underlying route sensor');
  await fireEvent(parentSensor, 'geometryChange', {
    nativeEvent: { ...modalGeometry('left'), navigationSide: 'left' },
  });
  expectCloseOutsideZoom('top');
  const zoom = screen.getByTestId(key + '-zoom');
  const stageStyle = screen.getByTestId(key + '-stage').props.style;
  await observeModal('right');
  expectCloseOutsideZoom('right');
  expect(screen.getByTestId(key + '-zoom')).toBe(zoom);
  await fireEvent(sensor, 'geometryChange', {
    nativeEvent: {
      ...modalGeometry('right'),
      viewportBounds: { x: 0, y: 0, width: 440, height: 760 },
    },
  });
  expectCloseOutsideZoom('bottom');
  expect(screen.getByTestId(key + '-zoom')).toBe(zoom);
  expect(screen.getByTestId(key + '-stage').props.style).toEqual(stageStyle);
});
