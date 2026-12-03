import { View } from 'react-native';
import type { Appointment } from '@orot/storage';
import { AppText as Text } from '../layout/AppText';
import { formatDateTime, t } from '../i18n';
import styles from './appointmentsStyles';
import { appointmentStatusLabel } from './appointmentsPresentation';

/** Shares the saved appointment detail fields without mounting reminder or edit controls. */
export function AppointmentFacts({
  appointment,
  startTime = Date.parse(appointment.effectiveAt),
}: {
  readonly appointment: Appointment;
  readonly startTime?: number;
}) {
  const formattedDateTime = formatDateTime(new Date(startTime));
  return (
    <View style={styles.cardFacts}>
      <Text
        style={styles.detailStatus}
        testID={`appointment-status-${appointment.id}`}
      >
        {appointmentStatusLabel(appointment)}
      </Text>
      <Text testID={`appointment-time-${appointment.id}`}>
        {formattedDateTime} · {t('appointments.localTime')}
      </Text>
      {appointment.note ? <Text>{appointment.note}</Text> : null}
    </View>
  );
}
