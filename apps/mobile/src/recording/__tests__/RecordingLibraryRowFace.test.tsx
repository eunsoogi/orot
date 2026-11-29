import { act, render, screen } from '@testing-library/react-native';
import { Animated, StyleSheet, Text } from 'react-native';
import { MaterialLibraryFace } from '../../layout/MaterialLibrarySwipeRow';

test('rounds and peels the divider at the first sub-point without changing total row height', async () => {
  const offset = new Animated.Value(0);
  const rule = StyleSheet.hairlineWidth;
  await render(
    <MaterialLibraryFace divider offset={offset} testID="swipe-face">
      <Text>Synthetic recording</Text>
    </MaterialLibraryFace>,
  );
  const face = () => screen.getByTestId('swipe-face');
  const divider = () => screen.getByTestId('swipe-face-divider');
  expect(face()).toHaveStyle({ borderRadius: 0, paddingBottom: rule });
  expect(divider()).toHaveStyle({
    left: 12,
    right: 12,
    height: rule,
    opacity: 1,
  });
  await act(() => offset.setValue(-0.5));
  expect(face()).toHaveStyle({ borderRadius: 10, paddingBottom: rule });
  expect(divider()).toHaveStyle({ opacity: 0.5 });
  await act(() => offset.setValue(-12.5));
  expect(face()).toHaveStyle({ borderRadius: 20, paddingBottom: rule });
  expect(divider()).toHaveStyle({ opacity: 0 });
  await act(() => offset.setValue(-0.25));
  expect(face()).toHaveStyle({ borderRadius: 5, paddingBottom: rule });
  expect(divider()).toHaveStyle({ opacity: 0.75 });
  await act(() => offset.setValue(0));
  expect(face()).toHaveStyle({ borderRadius: 0, paddingBottom: rule });
  expect(divider()).toHaveStyle({ opacity: 1 });
});
