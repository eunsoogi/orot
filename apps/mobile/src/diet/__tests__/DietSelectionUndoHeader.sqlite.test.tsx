import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealPrompts';
import '../testSupport/mockMealSessionDate';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  expectNoBand,
  shellTopFrames,
} from '../../layout/testSupport/topActionFrames';
import {
  genuineCompact,
  mountRegisteredDietRail,
  tallReading,
} from '../testSupport/dietRegisteredPageRailFixture';

/** An ordinary iPhone shows the selection actions on the top line, not on a rail. */
const phone = {
  ...genuineCompact(tallReading('right')),
  windowBounds: { x: 0, y: 0, width: 390, height: 760 },
  viewportBounds: { x: 0, y: 0, width: 390, height: 760 },
  safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
  reservedRegions: [],
};
const gear = 'navigation-tab-settings';
const remove = 'diet-export-delete';

test('on an ordinary iPhone Undo moves neither Delete nor Settings, and nothing down', async () => {
  const owner = await mountRegisteredDietRail('home', phone as never);
  try {
    await owner.publish(phone);
    await owner.settle();
    await waitFor(() =>
      expect(screen.getByTestId('diet-export-select')).toBeEnabled(),
    );
    await fireEvent.press(screen.getByTestId('diet-export-select'));
    const before = shellTopFrames(390);
    expect(Object.keys(before)).toEqual([
      'diet-export-cancel',
      'diet-export-execute',
      remove,
      gear,
    ]);
    await owner.offerUndo();
    // Undo joins the line before Delete, as in the bottom row, and stays in the page.
    const undo = await screen.findByTestId('diet-undo');
    const during = shellTopFrames(390);
    expect(Object.keys(during)).toEqual([
      'diet-export-cancel',
      'diet-export-execute',
      'diet-undo-action',
      remove,
      gear,
    ]);
    expect(during[remove]).toEqual(before[remove]);
    expect(during[gear]).toEqual(before[gear]);
    expect(new Set(Object.values(during).map(([, y]) => y))).toEqual(
      new Set([before[remove]![1]]),
    );
    expectNoBand(59);
    await fireEvent.press(undo);
    await waitFor(() =>
      expect(screen.queryByTestId('diet-undo-bar')).toBeNull(),
    );
    expect(shellTopFrames(390)).toEqual(before);
    await owner.verifyPreserved();
  } finally {
    await owner.close();
  }
});
