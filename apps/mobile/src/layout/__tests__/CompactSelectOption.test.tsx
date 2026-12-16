import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { CompactSelectOption } from '../CompactSelectOption';

test('the compact option is a 44-point radio row with stable selected and disabled semantics', async () => {
  const choose = jest.fn();
  const view = await render(
    <>
      <CompactSelectOption
        label="현재 모델"
        selected
        disabled
        testID="current"
        onPress={choose}
      />
      <CompactSelectOption
        label="다른 모델"
        selected={false}
        testID="another"
        onPress={choose}
      />
    </>,
  );
  const current = screen.getByRole('radio', { name: '현재 모델' });
  expect(current).toBeSelected();
  expect(current).toBeDisabled();
  expect(screen.getByTestId('current')).toBe(current);
  expect(StyleSheet.flatten(current.props.style).minHeight).toBe(44);
  await fireEvent.press(current);
  expect(choose).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('radio', { name: '다른 모델' }));
  expect(choose).toHaveBeenCalledTimes(1);
  await view.unmount();
});
