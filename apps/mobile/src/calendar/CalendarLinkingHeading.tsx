import { View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { calendarStyles as styles } from './calendarStyles';

/** The route heading remains above the continuous calendar's pinned weekdays. */
export function CalendarLinkingHeading({
  heading,
  flat,
}: {
  heading: string;
  flat: boolean;
}) {
  return (
    <View style={styles.heading}>
      <Text
        accessibilityRole="header"
        style={styles.title}
        testID="calendar-title"
      >
        {heading}
      </Text>
      {!flat ? (
        <Text style={styles.subtitle} testID="schedule-subtitle">
          {t('schedule.subtitle')}
        </Text>
      ) : null}
    </View>
  );
}
