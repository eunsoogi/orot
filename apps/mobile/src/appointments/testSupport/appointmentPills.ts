import { screen, within } from '@testing-library/react-native';

export function expectAppointmentPills() {
  for (const field of ['clinic', 'date', 'time', 'note']) {
    const id = 'appointment-' + field;
    const pill = screen.getByTestId(id + '-pill');
    expect(within(pill).getByTestId(id + '-input')).toBeVisible();
    expect(pill).not.toHaveStyle({ borderWidth: expect.any(Number) });
  }
  expect(
    screen.getByTestId('appointment-note-input').props.multiline,
  ).toBeUndefined();
}
