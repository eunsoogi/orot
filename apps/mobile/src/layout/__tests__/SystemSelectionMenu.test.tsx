import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { SystemSelectionMenu } from '../GlassIconButton';

it('hosts stable checked and disabled UIKit menu rows without an inline option list', async () => {
  const onSelect = jest.fn();
  const choices = [
    { id: 'selected', label: 'Selected' },
    { id: 'cached', label: 'Cached only', disabled: true },
  ];
  const form = (disabled = false) => (
    <SystemSelectionMenu
      label="Model"
      value="Selected"
      selected="selected"
      choices={choices}
      testID="test-system-select"
      disabled={disabled}
      onSelect={onSelect}
    >
      <Text>Model box</Text>
    </SystemSelectionMenu>
  );
  const view = await render(form());
  const target = () => screen.getByTestId('test-system-select');
  expect(target()).toHaveProp('accessibilityValue', { text: 'Selected' });
  expect(target()).toHaveProp('selector', {
    value: 'Selected',
    choices: [
      { id: 'selected', label: 'Selected', checked: true },
      { id: 'cached', label: 'Cached only', checked: false, disabled: true },
    ],
  });
  expect(screen.queryByRole('radiogroup')).toBeNull();
  expect(screen.queryByText('Cached only')).toBeNull();
  await fireEvent(target(), 'menuChoice', { nativeEvent: { id: 'cached' } });
  await fireEvent(target(), 'menuChoice', {
    nativeEvent: { id: 'not-current' },
  });
  expect(onSelect).not.toHaveBeenCalled();
  await fireEvent(target(), 'menuChoice', { nativeEvent: { id: 'selected' } });
  expect(onSelect).toHaveBeenCalledWith('selected');
  await view.rerender(form(true));
  await fireEvent(target(), 'menuChoice', { nativeEvent: { id: 'selected' } });
  expect(onSelect).toHaveBeenCalledTimes(1);
});
