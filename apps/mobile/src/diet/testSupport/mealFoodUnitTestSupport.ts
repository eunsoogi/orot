import { act, fireEvent, screen } from '@testing-library/react-native';
import { ActionSheetIOS } from 'react-native';

/** Opens the real unit selector, then delivers only the explicit native choice. */
export async function changeUnit(
  index: 0 | 1 | 2,
  testID = 'diet-food-unit-select',
) {
  const show = jest
    .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
    .mockImplementation((_options, callback) => callback(index));
  try {
    await act(async () => {
      await fireEvent.press(screen.getByTestId(testID));
    });
    expect(show).toHaveBeenCalledTimes(1);
  } finally {
    show.mockRestore();
  }
}
