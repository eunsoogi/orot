import { StyleSheet, View } from 'react-native';
import type { Appointment } from '@orot/domain';
import type { Published } from './useOverviewSavedVisitPreview';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import { VisitDayQuestionsContent } from '../VisitDayQuestionsContent';

/** Renders the saved questions, or why they are unavailable. Any failed
 * saved-list read offers an explicit retry, as the Visit screen does; a
 * changed visit does not, because reading the same list again cannot fix it. */
export function renderSavedVisitPreview({
  appointment,
  published,
  onRetry,
}: {
  appointment: Appointment;
  published: Exclude<Published, { status: 'empty' }>;
  onRetry?: () => void;
}) {
  return (
    <View style={styles.content} testID="overview-saved-visit-questions">
      {published.status === 'populated' ? (
        <VisitDayQuestionsContent
          appointment={appointment}
          saved={published.saved}
          presentation="overview"
        />
      ) : (
        <>
          <AppText accessibilityRole="alert">{published.message}</AppText>
          {published.retryable && onRetry ? (
            <AppButton
              testID="overview-saved-visit-questions-retry"
              title={t('nextVisit.saved.retry')}
              variant="secondary"
              size="compact"
              onPress={onRetry}
            />
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ content: { gap: 12 } });
