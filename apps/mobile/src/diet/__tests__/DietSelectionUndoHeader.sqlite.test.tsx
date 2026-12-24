import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealPrompts';
import '../testSupport/mockMealSessionDate';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import {
  genuineCompact,
  mountRegisteredDietRail,
  tallReading,
} from '../testSupport/dietRegisteredPageRailFixture';

/** An ordinary iPhone shows the selection actions in the page header, not on a rail. */
const phone = {
  ...genuineCompact(tallReading('right')),
  windowBounds: { x: 0, y: 0, width: 390, height: 760 },
  viewportBounds: { x: 0, y: 0, width: 390, height: 760 },
  safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
  reservedRegions: [],
};

/** Everything above the header that could move it, and the header's own order. */
function header() {
  const actions = screen.getByTestId('diet-home-title-actions');
  return {
    order: within(actions)
      .getAllByRole('button')
      .map(button => button.props.testID),
    actions: StyleSheet.flatten(actions.props.style),
    content: StyleSheet.flatten(
      screen.getByTestId('navigation-content-region').props.style,
    ),
    strip: screen.queryByTestId('navigation-top-chrome'),
  };
}

test('on an ordinary iPhone Undo does not push the selection actions down', async () => {
  const owner = await mountRegisteredDietRail('home', phone as never);
  try {
    await owner.publish(phone);
    await owner.settle();
    await waitFor(() =>
      expect(screen.getByTestId('diet-export-select')).toBeEnabled(),
    );
    await fireEvent.press(screen.getByTestId('diet-export-select'));
    const before = header();
    expect(before.order).toEqual([
      'diet-export-cancel',
      'diet-export-execute',
      'diet-export-delete',
    ]);
    await owner.offerUndo();
    // Undo stays reachable in the page, below the header.
    const undo = await screen.findByTestId('diet-undo');
    expect(header()).toEqual(before);
    await fireEvent.press(undo);
    await waitFor(() =>
      expect(screen.queryByTestId('diet-undo-bar')).toBeNull(),
    );
    expect(header()).toEqual(before);
    await owner.verifyPreserved();
  } finally {
    await owner.close();
  }
});
