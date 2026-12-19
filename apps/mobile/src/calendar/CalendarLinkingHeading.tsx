import { View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { NavigationPinnedRouteHeading } from '../navigation/NavigationRegisteredRouteHeading';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { t } from '../i18n';
import { useIsPinnedScheduleHeading } from './SchedulePinnedMaterial';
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
  const inset = useNavigationContentInset();
  const pinned = useIsPinnedScheduleHeading();
  const title = <PageHeading testID="calendar-title">{heading}</PageHeading>;
  return (
    <View style={styles.heading}>
      {flat && pinned ? (
        <NavigationPinnedRouteHeading
          topGutter={inset.paddingTop ?? styles.flatContainer.paddingTop}
        >
          {title}
        </NavigationPinnedRouteHeading>
      ) : (
        title
      )}
      {!flat ? (
        <Text style={styles.subtitle} testID="schedule-subtitle">
          {t('schedule.subtitle')}
        </Text>
      ) : null}
    </View>
  );
}
