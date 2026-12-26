import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { reportShortRailMount } from '../../navigation/testSupport/reportShortRailMount';
import {
  close,
  key,
  modalGeometry,
  modalSensor,
  present,
  rail,
  setPhotoRailViewport,
} from '../testSupport/fullScreenPhotoRailFixture';

test('a rejected photo rail yields its original direct actions to one proven lower slot and retires it on remount', async () => {
  const remove = jest.fn();
  setPhotoRailViewport({ width: 880, height: 760, fontScale: 1, scale: 2 });
  const view = await render(present(rail('right'), remove));
  try {
    const zoom = screen.getByTestId(key + '-zoom');
    const full = modalGeometry('right');
    const emit = (nativeEvent: object) =>
      fireEvent(modalSensor(), 'geometryChange', { nativeEvent });
    await emit(full);
    await emit({
      ...full,
      viewportBounds: full.windowBounds,
      navigationWidth: 48,
      dockedKeyboardFrame: { x: 440, y: 132, width: 440, height: 628 },
    });
    const native = () => screen.getByTestId(key + '-close-surface');
    expect(native().props.scrollRailPlan.pages).toEqual([
      ['page:close-photo'],
      ['page:delete-photo'],
    ]);
    await reportShortRailMount(native(), true, 1);
    await reportShortRailMount(native(), false, 2);
    const recovery = within(screen.getByTestId(key + '-controls'));
    const closeButton = recovery.getByTestId(key + '-close');
    const late =
      closeButton.props.onGlassIconPress ?? closeButton.props.onPress;
    const pager = recovery.getByTestId(key + '-controls-actions');
    await fireEvent.scroll(pager, {
      nativeEvent: { contentOffset: { x: 44, y: 0 } },
    });
    await fireEvent.press(recovery.getByTestId(key + '-delete'));
    expect(remove).toHaveBeenCalledTimes(1);
    await reportShortRailMount(native(), true, 3);
    expect(screen.queryByTestId(key + '-controls-actions')).toBeNull();
    await act(() => late());
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByTestId(key + '-zoom')).toBe(zoom);
  } finally {
    await view.unmount();
  }
});
