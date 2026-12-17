import {
  NavigationGeometryProvider,
  useNavigationGeometry,
} from '../../navigation/NavigationGeometryProvider';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  close,
  key,
  expectCloseOutsideZoom,
  modalGeometry,
  modalSensor,
  observeModal,
  present,
  rail,
  setPhotoRailViewport,
} from '../testSupport/fullScreenPhotoRailFixture';

test('fullscreen Close stays singular and does not guess a side after the mounted rail receipt retires', async () => {
  setPhotoRailViewport({ width: 880, height: 760, fontScale: 1, scale: 2 });
  await render(present(rail('right')));
  await observeModal('right');
  expectCloseOutsideZoom('right');
  await fireEvent(modalSensor(), 'geometryChange', {
    nativeEvent: {
      ...modalGeometry('right'),
      hingeObservationPending: true,
      attachedRailReceipt: undefined,
    },
  });
  expectCloseOutsideZoom('top');
  await observeModal('right');
  expectCloseOutsideZoom('right');
  await fireEvent(modalSensor(), 'geometryChange', {
    nativeEvent: {
      ...modalGeometry('right'),
      navigationFrame: undefined,
      navigationSide: undefined,
    },
  });
  const button = expectCloseOutsideZoom('bottom');
  await fireEvent.press(button);
  expect(close).toHaveBeenCalledTimes(1);
});

test.each(['left', 'right'] as const)(
  'is inert on one same-window %s pending observation and rejects true rotation',
  async side => {
    setPhotoRailViewport({ width: 880, height: 760, fontScale: 1, scale: 2 });
    await render(present(rail(side)));
    expect(screen.getAllByRole('button')).toHaveLength(1);
    const receipt = 'c1234b85-1234-1234-1234-c1234b851234';
    const base = { ...modalGeometry(side), attachedRailReceipt: receipt };
    const emit = (nativeEvent: object) =>
      fireEvent(modalSensor(), 'geometryChange', { nativeEvent });
    await emit(base);
    expectCloseOutsideZoom(side);
    const pending = {
      ...base,
      hasHinge: undefined,
      hingeObservationPending: true,
    };
    await emit(pending);
    const button = expectCloseOutsideZoom(side);
    expect(button).toBeDisabled();
    const surface = screen.getByTestId(key + '-close-surface');
    expect(surface).toHaveProp('dispatchRailAuthority', 'inert:' + receipt);
    await fireEvent(surface, 'action', {
      nativeEvent: { id: 'page:close-photo' },
    });
    expect(close).not.toHaveBeenCalled();
    await emit({
      ...pending,
      windowBounds: { ...base.windowBounds, width: 760, height: 880 },
    });
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByTestId(key + '-close-surface')).toBeNull();
  },
);

function PhotoAfterPresenterMeasurement() {
  return useNavigationGeometry() ? present(rail('right')) : null;
}

test('a full-window photo cannot dispatch from a detached or replaced presenter', async () => {
  setPhotoRailViewport({ width: 880, height: 760, fontScale: 1, scale: 2 });
  const first = 'c1234b85-1234-1234-1234-c1234b851234';
  const fresh = 'c1234b85-1234-1234-1234-c1234b851235';
  const geometry = modalGeometry('right');
  await render(
    <NavigationGeometryProvider>
      <PhotoAfterPresenterMeasurement />
    </NavigationGeometryProvider>,
  );
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    {
      nativeEvent: { ...geometry, attachedRailReceipt: first },
    },
  );
  expect(screen.getByTestId(key).props.presentationStyle).toBe(
    'overFullScreen',
  );
  const emit = (attachedRailReceipt?: string) =>
    fireEvent(modalSensor(), 'geometryChange', {
      nativeEvent: { ...geometry, attachedRailReceipt },
    });
  const nativeButton = () => screen.getByTestId(key + '-close-surface');
  const dispatch = (railAuthority: string) =>
    fireEvent(nativeButton(), 'action', {
      nativeEvent: { id: 'page:close-photo', railAuthority },
    });
  await emit();
  expect(expectCloseOutsideZoom('right')).toBeDisabled();
  expect(nativeButton()).toHaveProp('dispatchRailAuthority', 'inert:unproven');
  await dispatch(first);
  expect(close).not.toHaveBeenCalled();

  await emit(first);
  expect(expectCloseOutsideZoom('right')).toBeEnabled();
  const agedDispatch = nativeButton().props.onAction;
  await emit(fresh);
  await act(() =>
    agedDispatch({
      nativeEvent: { id: 'page:close-photo', railAuthority: first },
    }),
  );
  await dispatch(first);
  expect(close).not.toHaveBeenCalled();
  await dispatch(fresh);
  expect(close).toHaveBeenCalledTimes(1);
});
