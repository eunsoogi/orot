import { StyleSheet, View } from 'react-native';
import type { Appointment } from '@orot/domain';
import type { Published } from './useOverviewSavedVisitPreview';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import { generatedMaterialDate } from '../../generatedReports/generatedMaterialDate';
import { overviewArtifactStyles } from './overviewArtifactStyles';
import { VisitDayQuestionsContent } from '../VisitDayQuestionsContent';
import { appSpacing } from '../../layout/appSpacing';

/** Renders the saved questions, or why they are unavailable. Only a transient
 * read failure offers an explicit retry; a changed or deleted source and a
 * changed visit keep their own guidance, because reading again cannot fix
 * them. */
export function renderSavedVisitPreview({
  appointment,
  published,
  onRetry,
}: {
  appointment: Appointment;
  published: Exclude<Published, { status: 'empty' }>;
  onRetry?: () => void;
}) {
  const date =
    published.status === 'populated'
      ? generatedMaterialDate(published.saved.savedQuestionGroupCreatedAt)
      : undefined;
  return (
    <View style={styles.content} testID="overview-saved-visit-questions">
      {date ? (
        <AppText style={overviewArtifactStyles.caption}>
          {t('overview.analysis.savedReportDate', { date })}
        </AppText>
      ) : null}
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
              title={t('overview.artifact.retryRead')}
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

const styles = StyleSheet.create({ content: { gap: appSpacing.md } });
