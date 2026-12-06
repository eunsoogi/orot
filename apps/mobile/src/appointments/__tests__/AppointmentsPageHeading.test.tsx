import { render, screen } from '@testing-library/react-native';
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
