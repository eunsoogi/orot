import { View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { t } from '../i18n';
import { calendarStyles as styles } from './calendarStyles';

/** The route heading remains above the continuous calendar's pinned weekdays.
 * It uses the shared Settings page title; the pinned position is unchanged. */
export function CalendarLinkingHeading({
  heading,
  flat,
}: {
  heading: string;
  flat: boolean;
}) {
  return (
    <View style={styles.heading}>
      <PageHeading testID="calendar-title">{heading}</PageHeading>
      {!flat ? (
        <Text style={styles.subtitle} testID="schedule-subtitle">
          {t('schedule.subtitle')}
        </Text>
      ) : null}
    </View>
  );
}
