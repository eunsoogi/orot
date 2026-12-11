import { render, screen, within } from '@testing-library/react-native';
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
