import { reportShortRailMount } from '../../navigation/testSupport/reportShortRailMount';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { photoZoomCanvas } from '../PhotoZoomViewport';
import {
  close,
  expectCloseOutsideZoom,
  key,
  modalGeometry,
  geometryID,
  modalSensor,
  observeModal,
  onError,
  present,
  rail,
  setPhotoRailViewport,
} from '../testSupport/fullScreenPhotoRailFixture';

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
    setPhotoRailViewport({ width: 880, height: 760, fontScale: 2.8, scale: 2 });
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
    setPhotoRailViewport({ width: 360, height: 640, fontScale: 2.8, scale: 2 });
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
  setPhotoRailViewport({ width: 880, height: 760, fontScale: 1, scale: 2 });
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
  await fireEvent(dock, 'action', {
    nativeEvent: {
      id: 'page:delete-photo',
      railActionOwner: dock.props.railActionOwner,
    },
  });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
  await view.rerender(present(rail('right')));
  const readOnly = screen.getByTestId(key + '-close-surface');
  expect(readOnly.props.actions).toHaveLength(1);
  await fireEvent(readOnly, 'action', {
    nativeEvent: {
      id: 'page:delete-photo',
      railActionOwner: readOnly.props.railActionOwner,
    },
  });
  expect(remove).toHaveBeenCalledTimes(1);
  setPhotoRailViewport({ width: 320, height: 640, fontScale: 1, scale: 2 });
  await view.rerender(present(rail('right'), remove));
  await observeModal('compact');
  expectCloseOutsideZoom('top', 2);
  await fireEvent.press(screen.getByTestId(key + '-delete'));
  expect(remove).toHaveBeenCalledTimes(2);
});
test('ignores geometry from beneath the modal and bootstraps before rail controls report a side', async () => {
  setPhotoRailViewport({ width: 880, height: 760, fontScale: 1, scale: 2 });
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
  expect(screen.queryByTestId(key + '-controls')).toBeNull();
  await observeModal('compact');
  expectCloseOutsideZoom('top');
  expect(screen.getByTestId(key + '-zoom')).toBe(zoom);
  expect(screen.getByTestId(key + '-stage').props.style).toEqual(stageStyle);
});

test('a short owned sidebar only pages the original actions, without resizing the photo', async () => {
  const remove = jest.fn();
  setPhotoRailViewport({ width: 880, height: 760, fontScale: 1, scale: 2 });
  const view = await render(present(rail('right'), remove));
  try {
    await observeModal('right');
    const zoom = screen.getByTestId(key + '-zoom');
    const keyboard = (y: number) =>
      fireEvent(modalSensor(), 'geometryChange', {
        nativeEvent: {
          ...modalGeometry('right'),
          dockedKeyboardFrame: { x: 0, y, width: 880, height: 760 - y },
        },
      });
    await keyboard(132);
    const paged = screen.getByTestId(key + '-close-surface');
    expect(paged).toHaveProp('layoutMode', 'right');
    expect(paged.props.scrollRailPlan).toMatchObject({
      side: 'right',
      pages: [['page:close-photo'], ['page:delete-photo']],
    });
    expect(screen.queryByTestId('navigation-page-action-overflow')).toBeNull();
    // The host can prove the exact direct descriptors and dispatch token. Active
    // page visibility, swipe and touch clipping are separate UIKit assertions.
    expect(
      paged.props.actions.find(
        (action: { id: string }) => action.id === 'page:delete-photo',
      ),
    ).toMatchObject({
      accessibilityLabel: '이 사진 빼기',
      destructive: true,
    });
    const current = paged.props.railActionOwner;
    await reportShortRailMount(paged, true, 1);
    await fireEvent(paged, 'action', {
      nativeEvent: { id: 'page:delete-photo', railActionOwner: current },
    });
    expect(remove).toHaveBeenCalledTimes(1);

    const late = paged.props.onAction;
    await keyboard(65);
    const short = screen.getByTestId(key + '-close-surface');
    expect(short).toHaveProp('layoutMode', 'right');
    expect(short.props.scrollRailPlan).toBeUndefined();
    expect(screen.queryByTestId('navigation-page-action-overflow')).toBeNull();
    expect(screen.queryByTestId(key + '-close')).toBeNull();
    late({
      nativeEvent: { id: 'page:delete-photo', railActionOwner: current },
    });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId(key + '-zoom')).toBe(zoom);
    await observeModal('right');
    expect(screen.getByTestId(key + '-close')).toBeEnabled();
  } finally {
    await view.unmount();
  }
});
