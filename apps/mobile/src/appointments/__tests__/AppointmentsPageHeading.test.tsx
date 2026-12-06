import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';
import { t } from '../../i18n';
import {
  expectInside,
  expectSharedPageHeading,
} from '../../layout/pageHeadingTestSupport';
import AppointmentsScreen from '../AppointmentsScreen';

test('uses the Settings page title and gutter inside the appointment scroll', async () => {
  const store = createAppointmentStore();
  await render(<AppointmentsScreen repository={store.repository} />);

  await screen.findByTestId('appointments-empty');
  const title = screen.getByTestId('appointments-title');
  expectSharedPageHeading(title, t('appointments.title'));
  // The title scrolls with the list because the route scroll owner contains it.
  const scroll = screen.getByTestId('appointments-scroll');
  expectInside(title, scroll);
  // A direct scroll owner adds the shared 20pt/24pt gutter to the shell clearance once.
  expect(StyleSheet.flatten(scroll.props.contentContainerStyle)).toMatchObject({
    paddingTop: 24,
    paddingLeft: 20,
    paddingRight: 20,
  });
});

test('keeps the editor title outside the form card at the shared gutter', async () => {
  const store = createAppointmentStore();
  await render(<AppointmentsScreen repository={store.repository} />);
  await screen.findByTestId('appointments-empty');
  await fireEvent.press(screen.getByTestId('appointment-add'));

  const title = screen.getByTestId('appointment-form-title');
  expectSharedPageHeading(title, t('appointments.form.newTitle'));
  const scroll = screen.getByTestId('appointments-scroll');
  const card = screen.getByTestId('appointment-form');
  // Between the title and the scroll, no card, padding or border offsets it,
  // so only the scroll's shared 20/24 gutter places it, like the list title.
  const offsets = ['padding', 'paddingTop', 'paddingLeft', 'paddingHorizontal'];
  let node = title.parent;
  while (node && node !== scroll) {
    expect(node).not.toBe(card);
    const style = StyleSheet.flatten(node.props.style) ?? {};
    for (const key of offsets) expect(style).not.toHaveProperty(key);
    expect(style.borderWidth ?? 0).toBe(0);
    node = node.parent;
  }
  expect(node).toBe(scroll);
  expect(StyleSheet.flatten(scroll.props.contentContainerStyle)).toMatchObject({
    paddingTop: 24,
    paddingLeft: 20,
    paddingRight: 20,
  });
  // The card keeps its own padding and border for the fields.
  expect(StyleSheet.flatten(card.props.style)).toMatchObject({
    padding: 16,
    borderWidth: 1,
  });
});
