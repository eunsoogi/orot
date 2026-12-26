import { SavedReportDetail } from '../../layout/SavedReportDetail';
import { useMemo, type ReactNode } from 'react';
import { DailyNoRecordsNotice } from './DailyNoRecordsNotice';
import { ModalShortRailCloseEscape } from '../../layout/ModalShortRailCloseEscape';
import {
  useMeasuredModalShortCloseContent,
  type ModalShortCloseScrollMeasure,
} from '../../layout/useMeasuredModalShortCloseContent';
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
import {
  FloatingTopActionHost,
  topCloseAction,
} from '../../layout/FloatingTopActionHost';
import { ReportActionButton } from '../../layout/ReportActionButton';
import SafeAreaLayout from '../../layout/SafeAreaLayout';
import { NavigationModal } from '../../navigation/NavigationModal';
import {
  SavedDailyReportBody,
  type SavedDailySources,
} from '../../generatedReports/SavedDailyReportBody';
import type { ConversationReport } from '../../ragConversation/conversationReportTemplate';

import {
  useRailPreservingFullscreenPresentation,
  type RailPreservingFullscreenPresentation,
} from '../../layout/useRailPreservingModal';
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
  const presentation = useRailPreservingFullscreenPresentation(
    report !== undefined,
  );
  const subtitle = useDailyReportDetailSubtitle(date);
  const hasRegenerate = Boolean(onRegenerate);
  const reading = useMemo(
    () => ({
      report,
      revision,
      subtitle,
      sources,
      savedSources,
      sourceTimeZone,
      hasRegenerate,
    }),
    [
      report,
      revision,
      subtitle,
      sources,
      savedSources,
      sourceTimeZone,
      hasRegenerate,
    ],
  );
  return (
    <NavigationModal
      visible={report !== undefined}
      onRequestClose={onClose}
      onDismiss={onDismiss}
      presentationStyle={presentation.style}
    >
      {report ? (
        <MeasuredModalGeometry>
          <OverviewDailyReportModalFrame
            onClose={onClose}
            reading={reading}
            presentation={presentation}
          >
            {shortModalCloseMeasure => (
              <SafeAreaLayout
                scrollable
                outerScrollIndicator
                scrollTestID="overview-daily-report-detail"
                shortModalCloseMeasure={shortModalCloseMeasure}
              >
                <SavedReportDetail
                  testID="overview-daily-report-reading-column"
                  focusKey={revision}
                  kind="daily_report"
                  metadata={
                    <AppText style={styles.subtitle}>{subtitle}</AppText>
                  }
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
            )}
          </OverviewDailyReportModalFrame>
        </MeasuredModalGeometry>
      ) : null}
    </NavigationModal>
  );
}

function OverviewDailyReportModalFrame({
  onClose,
  reading,
  presentation,
  children,
}: {
  readonly onClose: () => void;
  readonly reading: object;
  readonly presentation: RailPreservingFullscreenPresentation;
  readonly children: (measure?: ModalShortCloseScrollMeasure) => ReactNode;
}) {
  const {
    rail,
    showCompactClose,
    recoverClose,
    activateCompactClose,
    activateRailEscape,
    activateAccessibilityEscape,
  } = useMeasuredModalClosePlacement(0, onClose, presentation, {
    testID: 'daily-report-detail-close',
    label: t('dailyReport.overview.closeDetails'),
    allowEscape: true,
  });
  const label = t('dailyReport.overview.closeDetails');
  const closeAction = topCloseAction(
    'page:daily-report-detail-close',
    'daily-report-detail-close',
    label,
  );
  const measure = useMeasuredModalShortCloseContent(recoverClose, reading);
  return (
    <View
      style={styles.window}
      accessibilityViewIsModal
      ref={measure.root}
      onLayout={recoverClose ? measure.invalidate : undefined}
      onAccessibilityEscape={activateAccessibilityEscape}
    >
      <FloatingTopActionHost
        actions={showCompactClose ? [closeAction] : []}
        onAction={activateCompactClose}
      >
        <View style={[styles.window, rail?.content]}>
          {children(recoverClose ? measure : undefined)}
        </View>
      </FloatingTopActionHost>
      {recoverClose && measure.clearance && (
        <ModalShortRailCloseEscape
          action={closeAction}
          onClose={activateRailEscape}
          ownedSide={rail?.rail.side}
          ownedAxis={rail?.rail.ownedAxis}
          testID="daily-report-detail-close-escape"
          contentClearance={measure.clearance}
        />
      )}
      {rail && <MeasuredModalCloseButton measurement={rail} />}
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
  refused = 0,
  onRegenerate,
}: {
  readonly report: ConversationReport;
  readonly savedSources?: SavedDailySources['savedSources'];
  readonly sourceTimeZone?: string;
  readonly sources?: ReactNode;
  readonly refused?: number;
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
      <DailyNoRecordsNotice refused={refused} />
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
