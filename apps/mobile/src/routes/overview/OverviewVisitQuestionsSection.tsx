import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { UpcomingVisitHeading } from '../../layout/UpcomingVisitHeading';
import { ReportActionButton } from '../../layout/ReportActionButton';
import { appSpacing } from '../../layout/appSpacing';
import { OverviewArtifactStatus } from './OverviewArtifactStatus';
import { OverviewArtifactCreateAction } from './OverviewArtifactCreateAction';
import { useOverviewArtifactReceipt } from './overviewArtifactReceipt';
import { overviewArtifactStyles } from './overviewArtifactStyles';
import type { OverviewWidgetBlockedState } from './overviewWidgetBlocked';

const testID = 'overview-artifact-visit-questions';
const createID = `${testID}-create`;

/** Question presentation only. The visit owner supplies existing drafts and actions. */
export function OverviewVisitQuestionsSection({
  status,
  content,
  disabled,
  blocked,
  actionBusy,
  onCreate,
  onRetry,
}: {
  readonly status: 'empty' | 'loading' | 'error' | 'ineligible';
  readonly content?: ReactNode;
  readonly disabled: boolean;
  readonly blocked?: OverviewWidgetBlockedState;
  readonly actionBusy: boolean;
  readonly onCreate: () => void;
  readonly onRetry?: () => void;
}) {
  useOverviewArtifactReceipt('visit-questions', content ? 'settled' : status);
  const label = t(
    actionBusy
      ? 'overview.widget.visit.creating'
      : 'overview.widget.visit.create',
  );
  return (
    <View style={styles.section} testID={testID}>
      <OverviewArtifactCreateAction
        testID={createID}
        title={label}
        disabled={disabled}
        busy={actionBusy}
        blocked={blocked}
        onPress={onCreate}
        renderAction={hint => (
          <View style={styles.header}>
            <UpcomingVisitHeading
              label={t('overview.artifact.visitTitle')}
              testID={`${testID}-heading`}
            />
            <ReportActionButton
              label={label}
              onPress={onCreate}
              disabled={disabled}
              busy={actionBusy}
              testID={createID}
              accessibilityHint={hint}
            />
          </View>
        )}
      />
      {content ? (
        <View style={overviewArtifactStyles.body} testID={`${testID}-body`}>
          {status === 'error' ? (
            <AppText
              accessibilityRole="alert"
              style={overviewArtifactStyles.caption}
            >
              {t('overview.artifact.error')}
            </AppText>
          ) : null}
          {content}
        </View>
      ) : (
        <OverviewArtifactStatus
          intent="visit-questions"
          status={status}
          testID={testID}
          hideSpinner={actionBusy}
          onRetry={onRetry}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: appSpacing.sm, minWidth: 0 },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
});
