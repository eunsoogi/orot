import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { UpcomingVisitHeading } from '../../layout/UpcomingVisitHeading';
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
  generationFailed = false,
  generationFailure,
  generationNoEvidence,
  generationNoSupportedTopic = false,
  onCreate,
  onRetry,
}: {
  readonly status: 'empty' | 'loading' | 'error' | 'ineligible';
  readonly content?: ReactNode;
  readonly disabled: boolean;
  readonly blocked?: OverviewWidgetBlockedState;
  readonly actionBusy: boolean;
  readonly generationFailed?: boolean;
  /** Why the last creation failed, when the card can name it. */
  readonly generationFailure?: string;
  readonly generationNoEvidence?: 'generic' | 'recent_local_health';
  readonly generationNoSupportedTopic?: boolean;
  readonly onCreate: () => void;
  readonly onRetry?: () => void;
}) {
  useOverviewArtifactReceipt('visit-questions', content ? 'settled' : status);
  const statusText =
    !actionBusy && generationFailed
      ? generationFailure || t('overview.widget.visit.failureUnknown')
      : undefined;
  const statusMessage =
    statusText !== undefined
      ? undefined
      : !actionBusy && generationNoSupportedTopic
        ? 'overview.widget.visit.noSupportedTopic'
        : !actionBusy && generationNoEvidence
          ? generationNoEvidence === 'recent_local_health'
            ? 'overview.widget.visit.recentHealthEmpty'
            : 'ragConversation.noEvidence'
          : undefined;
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
        capsule
        wrapAction={visitQuestionHeader}
      />
      {content ? (
        <View style={overviewArtifactStyles.body} testID={`${testID}-body`}>
          {status === 'error' || statusText || statusMessage ? (
            <AppText
              accessibilityRole="alert"
              style={overviewArtifactStyles.caption}
            >
              {statusText ??
                t(
                  statusMessage ??
                    (generationFailed
                      ? 'overview.widget.visit.failureUnknown'
                      : 'overview.artifact.error'),
                )}
            </AppText>
          ) : null}
          {content}
        </View>
      ) : (
        <OverviewArtifactStatus
          intent="visit-questions"
          status={status}
          message={statusMessage}
          messageText={statusText}
          testID={testID}
          generationBusy={actionBusy}
          onRetry={onRetry}
        />
      )}
    </View>
  );
}

function visitQuestionHeader(action: ReactNode) {
  return (
    <View style={styles.header}>
      <UpcomingVisitHeading
        label={t('overview.artifact.visitTitle')}
        testID={`${testID}-heading`}
      />
      {action}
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
