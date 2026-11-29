import { act, render, screen } from '@testing-library/react-native';
import { Animated, StyleSheet, Text } from 'react-native';
import { materialLibraryStyles } from '../../layout/MaterialLibraryRows';
import { RecordingLibraryRowFace } from '../RecordingLibraryRowFace';

test('rounds and peels the divider at the first sub-point without changing total row height', async () => {
  const offset = new Animated.Value(0);
  const gap = materialLibraryStyles.row.paddingVertical;
  const rule = StyleSheet.hairlineWidth;
  await render(
    <RecordingLibraryRowFace divider offset={offset} testID="swipe-face">
      <Text>Synthetic recording</Text>
    </RecordingLibraryRowFace>,
  );
  const face = () => screen.getByTestId('swipe-face');
  expect(face()).toHaveStyle({
    borderRadius: 0,
    borderBottomWidth: rule,
    paddingBottom: gap,
  });
  await act(() => offset.setValue(-0.5));
  expect(face()).toHaveStyle({
    borderRadius: 10,
    borderBottomWidth: rule / 2,
    paddingBottom: gap + rule / 2,
  });
  await act(() => offset.setValue(-12.5));
  expect(face()).toHaveStyle({
    borderRadius: 20,
    borderBottomWidth: 0,
    paddingBottom: gap + rule,
  });
  await act(() => offset.setValue(0));
  expect(face()).toHaveStyle({
    borderRadius: 0,
    borderBottomWidth: rule,
    paddingBottom: gap,
  });
});
