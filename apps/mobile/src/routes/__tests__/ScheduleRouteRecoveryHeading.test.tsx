import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { CalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import type { CalendarBridge } from '../../calendar/types';
import { t } from '../../i18n';
import { expectSharedPageHeading } from '../../layout/testSupport/pageHeadingTestSupport';
import { ScheduleRoute } from '../ScheduleRoute';

/** Schedule's loading and recovery states replace the calendar as the whole
 * page, so they keep the Settings page title at the shared gutter. */
test.each(['loading', 'failed'] as const)(
  'keeps the Settings page title while appointments are %s',
  async appointmentState => {
    await render(
      <ScheduleRoute
        appointmentRepository={null}
        appointmentState={appointmentState}
        bridge={{} as CalendarBridge}
        calendarSync={{} as CalendarAutoSyncState}
        onRetry={jest.fn()}
        onOpenAppointments={jest.fn()}
        onOpenMedicalAppointments={jest.fn()}
        onAppointmentsChanged={jest.fn()}
      />,
    );
    const title = screen.getByTestId('schedule-fallback-title');
    expectSharedPageHeading(title, t('schedule.title'));
    expect(StyleSheet.flatten(title.parent!.props.style)).toMatchObject({
      paddingHorizontal: 20,
      paddingTop: 24,
    });
  },
);
