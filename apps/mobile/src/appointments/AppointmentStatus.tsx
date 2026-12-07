import { AppText as Text } from '../layout/AppText';
import styles from './appointmentsStyles';

/** Save notices and errors. Screens render them right after the page title,
 * so the Settings page title stays the first content of the scroll. */
export function AppointmentStatus({
  notice,
  error,
}: {
  readonly notice: string;
  readonly error: string;
}) {
  return (
    <>
      {notice ? <Text accessibilityLiveRegion="polite">{notice}</Text> : null}
      {error ? (
        <Text
          accessibilityRole="alert"
          style={styles.error}
          testID="appointment-error"
        >
          {error}
        </Text>
      ) : null}
    </>
  );
}
