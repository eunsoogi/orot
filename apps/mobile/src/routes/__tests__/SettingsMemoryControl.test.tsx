import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { SettingsMemoryControl } from '../SettingsMemoryControl';

test('the title, separate info and native switch share the same vertically centered row', async () => {
  await render(
    <SettingsMemoryControl
      title="Test setting"
      description={['Information']}
      value={true}
      disabled={false}
      onValueChange={jest.fn()}
      error={false}
      testID="sample"
    />,
  );
  const row = screen.getByTestId('sample-row');
  expect(StyleSheet.flatten(row.props.style)).toMatchObject({
    flexDirection: 'row',
    alignItems: 'center',
  });
  expect(within(row).getByTestId('sample-title')).toHaveTextContent(
    'Test setting',
  );
  expect(within(row).getByTestId('sample-info')).toBeVisible();
  expect(
    StyleSheet.flatten(within(row).getByTestId('sample-toggle').props.style),
  ).toMatchObject({ alignSelf: 'center' });
});

test('an unknown value without recovery keeps a disabled neutral control that does not read as OFF', async () => {
  const onValueChange = jest.fn();
  await render(
    <SettingsMemoryControl
      title="Test setting"
      description={['Information']}
      value={undefined}
      disabled={false}
      onValueChange={onValueChange}
      status="Checking"
      error={false}
      testID="sample"
    />,
  );
  const row = screen.getByTestId('sample-row');
  expect(within(row).queryByTestId('sample-toggle')).toBeNull();
  const control = within(row).getByTestId('sample-recover');
  expect(control).toBeDisabled();
  expect(control.props.accessibilityLabel).toBe('Test setting, Checking');
  expect(control.props.accessibilityValue?.text).toBeUndefined();
  expect(control.props.accessibilityRole).toBe('button');
  expect(onValueChange).not.toHaveBeenCalled();
});

test('an unknown value with recovery keeps the enabled recovery control in the switch position', async () => {
  const onRecover = jest.fn();
  await render(
    <SettingsMemoryControl
      title="Test setting"
      description={['Information']}
      value={undefined}
      disabled={false}
      onValueChange={jest.fn()}
      onRecover={onRecover}
      status="Unavailable"
      error
      testID="sample"
    />,
  );
  const control = within(screen.getByTestId('sample-row')).getByTestId(
    'sample-recover',
  );
  expect(control).toBeEnabled();
  await fireEvent.press(control);
  expect(onRecover).toHaveBeenCalledTimes(1);
});
