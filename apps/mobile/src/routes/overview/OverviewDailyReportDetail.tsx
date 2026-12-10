import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';
import { PageHeading } from '../../layout/PageHeading';
import SafeAreaLayout from '../../layout/SafeAreaLayout';
import { appSpacing } from '../../layout/appSpacing';
import { TitleBadgeLine } from '../../layout/TitleBadgeLine';
import { NavigationModal } from '../../navigation/NavigationModal';
import { ConversationReportText } from '../../ragConversation/ConversationReportText';
import type { ConversationReport } from '../../ragConversation/conversationReportTemplate';

export function OverviewDailyReportDetail({
  report,
  date,
  revision,
  sources,
  onClose,
  onDismiss,
}: {
  readonly report?: ConversationReport;
  readonly date?: string;
  readonly revision?: string;
  readonly sources?: ReactNode;
  readonly onClose: () => void;
  readonly onDismiss: () => void;
}) {
  return (
    <NavigationModal
      visible={report !== undefined}
      onRequestClose={onClose}
      onDismiss={onDismiss}
      presentationStyle="fullScreen"
    >
      {report ? (
        <SafeAreaLayout
          scrollable
          outerScrollIndicator
          scrollTestID="overview-daily-report-detail"
        >
          <View style={styles.content}>
            <AppButton
              title={t('dailyReport.overview.closeDetails')}
              size="compact"
              variant="text"
              style={styles.close}
              onPress={onClose}
            />
            <TitleBadgeLine badge={date}>
              <PageHeading accessibilityFocusKey={revision}>
                {t('overview.artifact.dailyTitle')}
              </PageHeading>
            </TitleBadgeLine>
            <ConversationReportText report={report} showTitle={false} />
            {sources}
          </View>
        </SafeAreaLayout>
      ) : null}
    </NavigationModal>
  );
}

const styles = StyleSheet.create({
  content: { padding: appSpacing.lg, gap: appSpacing.md },
  close: { alignSelf: 'flex-start' },
});
