import { fireEvent, screen } from '@testing-library/react-native';

/** Sends the UIKit wheel event without exposing a duplicate accessibility element. */
export async function changeUnit(index: 0 | 1) {
  await fireEvent(
    screen.getByTestId('diet-food-unit-wheel', { includeHiddenElements: true }),
    'changeSelection',
    { nativeEvent: { index } },
  );
}
