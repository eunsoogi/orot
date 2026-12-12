import { reportReadingLayout } from '../../layout/reportReadingLayout';
import type { DailyReportSourceRecord } from '@orot/domain';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAssistantAppearance } from '../../assistantAppearance/AssistantAppearanceProvider';
import { defaultAssistantName } from '../../assistantAppearance/appearance';
import { formatDate, t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { AppButton } from '../../layout/AppButton';
import { PageHeading } from '../../layout/PageHeading';
import SafeAreaLayout from '../../layout/SafeAreaLayout';
import { appSpacing } from '../../layout/appSpacing';
import { NavigationModal } from '../../navigation/NavigationModal';
import { ConversationReportText } from '../../ragConversation/ConversationReportText';
import type { ConversationReport } from '../../ragConversation/conversationReportTemplate';
import { OverviewDailyReportSources } from './OverviewDailyReportSources';

export function OverviewDailyReportDetail({
  report,
  date,
  revision,
  sources,
  savedSources,
  sourceTimeZone,
  onClose,
  onDismiss,
  onRegenerate,
}: {
  readonly report?: ConversationReport;
  readonly date?: string;
  readonly revision?: string;
  readonly sources?: ReactNode;
  readonly savedSources?: readonly DailyReportSourceRecord[];
  readonly sourceTimeZone?: string;
  readonly onClose: () => void;
  readonly onDismiss: () => void;
  readonly onRegenerate?: () => void;
}) {
  const subtitle = useDailyReportDetailSubtitle(date);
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
          <View
            testID="overview-daily-report-reading-column"
            style={[
              reportReadingLayout.column,
              reportReadingLayout.sections,
              styles.content,
            ]}
          >
            <AppButton
              title={t('dailyReport.overview.closeDetails')}
              size="compact"
              variant="text"
              style={styles.close}
              onPress={onClose}
            />
            <PageHeading accessibilityFocusKey={revision}>
              {t('overview.artifact.dailyTitle')}
            </PageHeading>
            <AppText style={styles.subtitle}>{subtitle}</AppText>
            <OverviewDailyReportContent
              report={report}
              savedSources={savedSources}
              sourceTimeZone={sourceTimeZone}
              sources={sources}
              onRegenerate={onRegenerate}
            />
          </View>
        </SafeAreaLayout>
      ) : null}
    </NavigationModal>
  );
}

/** The saved date uses the same localization in the modal and shared route. */
export function useDailyReportDetailSubtitle(date?: string) {
  const name = useAssistantAppearance()?.value?.name ?? defaultAssistantName;
  const localizedDate = date
    ? formatDate(new Date(`${date}T00:00:00Z`), {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
      })
    : undefined;
  return t('dailyReport.overview.detailSubtitle', {
    date: localizedDate ?? '',
    name,
  });
}

export function OverviewDailyReportContent({
  report,
  savedSources,
  sourceTimeZone,
  sources,
  onRegenerate,
}: {
  readonly report: ConversationReport;
  readonly savedSources?: readonly DailyReportSourceRecord[];
  readonly sourceTimeZone?: string;
  readonly sources?: ReactNode;
  readonly onRegenerate?: () => void;
}) {
  return (
    <>
      <ConversationReportText
        report={report}
        showTitle={false}
        appearance="dailyDetail"
      />
      <OverviewDailyReportSources
        records={savedSources}
        timeZone={sourceTimeZone}
      />
      {sources}
      {onRegenerate ? (
        <AppButton
          title={t('dailyReport.overview.regenerate')}
          size="compact"
          variant="text"
          style={styles.close}
          onPress={onRegenerate}
          testID="overview-daily-report-regenerate"
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingVertical: appSpacing.lg },
  close: { alignSelf: 'flex-start' },
  subtitle: { color: appColors.secondary },
});
