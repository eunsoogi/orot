import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { FullScreenPhotoViewer } from '../FullScreenPhotoViewer';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import {
  firstShortModal,
  modalWindowSensorID,
  tallModalPresenter,
} from '../testSupport/firstShortModalGeometryFixture';

const fixture = 'owned-synthetic-photo';
const closeID = fixture + '-close',
  removeID = fixture + '-delete';
it.each(['left', 'right', 'compact'] as const)(
  'gates Photo Close to the live %s modal owner',
  async side => {
    const close = jest.fn();
    const remove = jest.fn();
    const view = (visible: boolean) => (
      <NavigationGeometryProvider>
        {visible && (
          <FullScreenPhotoViewer
            photoURI="file:///synthetic-fixture.jpg"
            testID={fixture}
            closeLabel="Close synthetic photo"
            imageLabel="Synthetic photo"
            onClose={close}
            deletePhoto={{ label: 'Remove synthetic photo', onPress: remove }}
          />
        )}
      </NavigationGeometryProvider>
    );
    const mounted = await render(view(false));
    if (side !== 'compact') {
      const parent = screen.getByTestId(modalWindowSensorID, {
        includeHiddenElements: true,
      });
      await fireEvent(parent, 'geometryChange', {
        nativeEvent: tallModalPresenter(side),
      });
    }
    await mounted.rerender(view(true));
    const sheet = await screen.findByTestId(fixture);
    expect(sheet).toHaveProp(
      'presentationStyle',
      side === 'compact' ? 'fullScreen' : 'overFullScreen',
    );
    const early = Boolean(within(sheet).queryByTestId(closeID));
    if (side === 'compact') {
      expect(early).toBe(true);
      await fireEvent.press(within(sheet).getByTestId(closeID));
      expect(close).toHaveBeenCalledTimes(1);
      return;
    }
    const sensor = within(sheet).getByTestId(modalWindowSensorID, {
      includeHiddenElements: true,
    });
    const first = firstShortModal(side);
    await fireEvent(sensor, 'geometryChange', { nativeEvent: first });
    expect(within(sheet).getByTestId(closeID)).toBeEnabled();
    expect(within(sheet).queryByTestId(removeID)).toBeNull();
    const stale = within(sheet).getByTestId(closeID).props.onPress;
    await fireEvent(sensor, 'geometryChange', {
      nativeEvent: { windowDetached: first.windowObservationID },
    });
    const detached = Boolean(within(sheet).queryByTestId(closeID));
    const detachedDelete = Boolean(within(sheet).queryByTestId(removeID));
    if (typeof stale === 'function') await act(async () => stale());
    expect(close).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    const frame = { x: 0, y: 0, width: 390, height: 760 };
    await fireEvent(sensor, 'geometryChange', {
      nativeEvent: {
        windowObservationID: 'bf823bed-ad3f-43b4-986f-3a19fe502c89',
        windowBounds: frame,
        viewportBounds: frame,
        safeAreaInsets: first.safeAreaInsets,
        hasHinge: false,
        reservedRegionsSupported: true,
        reservedRegions: [],
      },
    });
    expect(within(sheet).getByTestId(closeID)).toBeEnabled();
    expect(within(sheet).getByTestId(removeID)).toBeEnabled();
    const priorClose = within(sheet).getByTestId(closeID).props.onPress;
    const priorRemove = within(sheet).getByTestId(removeID).props.onPress;
    expect(typeof priorClose).toBe('function');
    expect(typeof priorRemove).toBe('function');
    await act(async () => {
      sensor.props.onGeometryChange({
        nativeEvent: {
          ...first,
          windowObservationID: 'bf823bed-ad3f-43b4-986f-3a19fe502c89',
        },
      });
      priorClose();
      priorRemove();
    });
    expect(close).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(within(sheet).queryByTestId(removeID)).toBeNull();
    await fireEvent.press(within(sheet).getByTestId(closeID));
    expect(close).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    expect({ early, detached, detachedDelete }).toEqual({
      early: false,
      detached: false,
      detachedDelete: false,
    });
  },
);
