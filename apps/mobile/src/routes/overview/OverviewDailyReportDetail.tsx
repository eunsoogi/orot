import type { DailyReportSourceRecord } from '@orot/domain';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { sourceLabel } from '../../aiFeatures/integration/dailyReportCoveragePresentation';
import { useAssistantAppearance } from '../../assistantAppearance/AssistantAppearanceProvider';
import { defaultAssistantName } from '../../assistantAppearance/appearance';
import { formatDate, t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appTypography } from '../../layout/appTypography';
import { AppButton } from '../../layout/AppButton';
import { PageHeading } from '../../layout/PageHeading';
import SafeAreaLayout from '../../layout/SafeAreaLayout';
import { appSpacing } from '../../layout/appSpacing';
import { NavigationModal } from '../../navigation/NavigationModal';
import { ConversationReportText } from '../../ragConversation/ConversationReportText';
import type { ConversationReport } from '../../ragConversation/conversationReportTemplate';

export function OverviewDailyReportDetail({
  report,
  date,
  revision,
  sources,
  savedSources,
  onClose,
  onDismiss,
  onRegenerate,
}: {
  readonly report?: ConversationReport;
  readonly date?: string;
  readonly revision?: string;
  readonly sources?: ReactNode;
  readonly savedSources?: readonly DailyReportSourceRecord[];
  readonly onClose: () => void;
  readonly onDismiss: () => void;
  readonly onRegenerate?: () => void;
}) {
  const name = useAssistantAppearance()?.value?.name ?? defaultAssistantName;
  const sourceNames = [
    ...new Set(savedSources?.map(source => sourceLabel(source.source))),
  ];
  const localizedDate = date
    ? formatDate(new Date(`${date}T00:00:00Z`), {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
      })
    : undefined;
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
            <PageHeading accessibilityFocusKey={revision}>
              {t('overview.artifact.dailyTitle')}
            </PageHeading>
            <AppText style={styles.subtitle}>
              {t('dailyReport.overview.detailSubtitle', {
                date: localizedDate ?? '',
                name,
              })}
            </AppText>
            <ConversationReportText report={report} showTitle={false} />
            {sourceNames.length ? (
              <View style={styles.sourceList}>
                <AppText
                  accessibilityRole="header"
                  style={styles.sourceHeading}
                >
                  {t('dailyReport.overview.detailSources')}
                </AppText>
                {sourceNames.map(label => (
                  <AppText key={label}>{label}</AppText>
                ))}
              </View>
            ) : null}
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
          </View>
        </SafeAreaLayout>
      ) : null}
    </NavigationModal>
  );
}

const styles = StyleSheet.create({
  content: { padding: appSpacing.lg, gap: appSpacing.md },
  close: { alignSelf: 'flex-start' },
  subtitle: { color: appColors.secondary },
  sourceList: { gap: appSpacing.sm },
  sourceHeading: appTypography.bodyStrong,
});
