import '../../../test-support/mocks/safeArea';
import { useLayoutEffect } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import { useNavigationWindowObservation } from '../../navigation/NavigationGeometryProvider';
import {
  MeasuredModalGeometry,
  useOwnedModalCompactClose,
} from '../MeasuredModalRail';
import {
  firstShortModal,
  modalWindowSensorID,
  tallModalPresenter,
} from '../testSupport/firstShortModalGeometryFixture';
import { observedAttachedShortNavigationEdge } from '../../navigation/navigationDuoGeometry';

function Body({
  close,
  observe,
}: {
  close: () => void;
  observe: (activate: () => void) => void;
}) {
  const { geometry } = useNavigationWindowObservation();
  const fits = !geometry || !observedAttachedShortNavigationEdge(geometry);
  const action = useOwnedModalCompactClose(undefined, fits, close, false);
  useLayoutEffect(() => {
    observe(action.activate);
  }, [action.activate, observe]);
  return action.show ? (
    <Pressable testID="ordinary-modal-close-lease" onPress={action.activate}>
      <Text>Close synthetic modal</Text>
    </Pressable>
  ) : null;
}

it.each([true, false])(
  'keeps the ordinary close until a positive mounted contour arrives (hinge=%s)',
  async hasHinge => {
    const close = jest.fn();
    let latest!: () => void;
    const observe = (activate: () => void) => {
      latest = activate;
    };
    const ui = await render(
      <MeasuredModalGeometry>
        <Body close={close} observe={observe} />
      </MeasuredModalGeometry>,
    );
    const id = 'ordinary-modal-close-lease';
    const top = screen.getByTestId(id);
    await fireEvent.press(top);
    expect(close).toHaveBeenCalledTimes(1);
    const old = latest;
    const sensor = screen.getByTestId(modalWindowSensorID, {
      includeHiddenElements: true,
    });
    await act(async () => {
      sensor.props.onGeometryChange({
        nativeEvent: { ...firstShortModal('right'), hasHinge },
      });
      old();
    });
    expect(screen.queryByTestId(id)).toBeNull();
    expect(close).toHaveBeenCalledTimes(1);
    await act(async () => old());
    expect(close).toHaveBeenCalledTimes(1);
    await fireEvent(sensor, 'geometryChange', {
      nativeEvent: { windowDetached: firstShortModal().windowObservationID },
    });
    expect(screen.queryByTestId(id)).toBeNull();
    await fireEvent(sensor, 'geometryChange', {
      nativeEvent: {
        ...tallModalPresenter('right'),
        navigationSide: undefined,
        navigationWidth: undefined,
        navigationFrame: undefined,
        attachedRailReceipt: undefined,
        dockedKeyboardFrame: undefined,
        hasHinge: false,
      },
    });
    await fireEvent.press(screen.getByTestId(id));
    expect(close).toHaveBeenCalledTimes(2);
    const fresh = latest;
    await ui.unmount();
    await act(async () => fresh());
    expect(close).toHaveBeenCalledTimes(2);
  },
);
