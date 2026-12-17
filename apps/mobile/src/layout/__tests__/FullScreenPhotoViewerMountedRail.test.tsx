import { fireEvent, render } from '@testing-library/react-native';
import {
  close,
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
    nativeEvent: { ...modalGeometry('right'), hingeObservationPending: true },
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
