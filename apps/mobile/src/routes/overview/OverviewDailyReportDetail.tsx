import { SavedReportDetail } from '../../layout/SavedReportDetail';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  MeasuredModalCloseButton,
  MeasuredModalGeometry,
  useMeasuredModalClosePlacement,
} from '../../layout/MeasuredModalRail';
import { useAssistantAppearance } from '../../assistantAppearance/AssistantAppearanceProvider';
import { defaultAssistantName } from '../../assistantAppearance/appearance';
import { t } from '../../i18n';
import { generatedMaterialDate } from '../../generatedReports/generatedMaterialDate';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { FloatingModalActionHeader } from '../../layout/FloatingModalActionHeader';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ReportActionButton } from '../../layout/ReportActionButton';
import SafeAreaLayout from '../../layout/SafeAreaLayout';
import { NavigationModal } from '../../navigation/NavigationModal';
import {
  SavedDailyReportBody,
  type SavedDailySources,
} from '../../generatedReports/SavedDailyReportBody';
import type { ConversationReport } from '../../ragConversation/conversationReportTemplate';

import { useRailPreservingFullscreen } from '../../layout/useRailPreservingModal';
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
  readonly savedSources?: SavedDailySources['savedSources'];
  readonly sourceTimeZone?: string;
  readonly onClose: () => void;
  readonly onDismiss: () => void;
  readonly onRegenerate?: () => void;
}) {
  const presentation = useRailPreservingFullscreen(report !== undefined);
  const subtitle = useDailyReportDetailSubtitle(date);
  return (
    <NavigationModal
      visible={report !== undefined}
      onRequestClose={onClose}
      onDismiss={onDismiss}
      presentationStyle={presentation}
    >
      {report ? (
        <MeasuredModalGeometry>
          <OverviewDailyReportModalFrame onClose={onClose}>
            <SafeAreaLayout
              scrollable
              outerScrollIndicator
              scrollTestID="overview-daily-report-detail"
            >
              <SavedReportDetail
                testID="overview-daily-report-reading-column"
                focusKey={revision}
                kind="daily_report"
                metadata={<AppText style={styles.subtitle}>{subtitle}</AppText>}
              >
                <OverviewDailyReportContent
                  report={report}
                  savedSources={savedSources}
                  sourceTimeZone={sourceTimeZone}
                  sources={sources}
                  onRegenerate={onRegenerate}
                />
              </SavedReportDetail>
            </SafeAreaLayout>
          </OverviewDailyReportModalFrame>
        </MeasuredModalGeometry>
      ) : null}
    </NavigationModal>
  );
}

function OverviewDailyReportModalFrame({
  onClose,
  children,
}: {
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const { rail, showCompactClose } = useMeasuredModalClosePlacement(0);
  const label = t('dailyReport.overview.closeDetails');
  return (
    <View
      style={styles.window}
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}
    >
      {showCompactClose ? (
        <SafeAreaView edges={['top', 'left', 'right']}>
          <FloatingModalActionHeader label={label} onPress={onClose} />
        </SafeAreaView>
      ) : null}
      <View style={[styles.window, rail?.content]}>{children}</View>
      {rail && (
        <MeasuredModalCloseButton
          measurement={rail}
          close={onClose}
          label={label}
          testID="daily-report-detail-close"
        />
      )}
    </View>
  );
}

/** The saved date uses the same localization in the modal and shared route. */
export function useDailyReportDetailSubtitle(date?: string) {
  const name = useAssistantAppearance()?.value?.name ?? defaultAssistantName;
  const localizedDate = generatedMaterialDate(date);
  return localizedDate
    ? t('dailyReport.overview.detailSubtitle', { date: localizedDate, name })
    : t('overview.assistantAnalysis', { name });
}

export function OverviewDailyReportContent({
  report,
  savedSources,
  sourceTimeZone,
  sources,
  onRegenerate,
}: {
  readonly report: ConversationReport;
  readonly savedSources?: SavedDailySources['savedSources'];
  readonly sourceTimeZone?: string;
  readonly sources?: ReactNode;
  readonly onRegenerate?: () => void;
}) {
  return (
    <>
      <SavedDailyReportBody
        report={report}
        savedSources={savedSources}
        timeZone={sourceTimeZone}
        showSourceMetadata={!sources}
      />
      {sources}
      {onRegenerate ? (
        <ReportActionButton
          label={t('dailyReport.overview.regenerate')}
          onPress={onRegenerate}
          testID="overview-daily-report-regenerate"
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
  subtitle: { color: appColors.secondary },
});
