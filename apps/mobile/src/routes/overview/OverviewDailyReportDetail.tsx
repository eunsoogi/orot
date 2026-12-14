import { reportReadingLayout } from '../../layout/reportReadingLayout';
import type { DailyReportSourceRecord } from '@orot/domain';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppSymbol } from '../../layout/AppSymbol';
import {
  MeasuredModalGeometry,
  useMeasuredModalCloseRail,
} from '../../layout/MeasuredModalRail';
import { useAssistantAppearance } from '../../assistantAppearance/AssistantAppearanceProvider';
import { defaultAssistantName } from '../../assistantAppearance/appearance';
import { t } from '../../i18n';
import { generatedMaterialDate } from '../../generatedReports/generatedMaterialDate';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { AppButton } from '../../layout/AppButton';
import { PageHeading } from '../../layout/PageHeading';
import SafeAreaLayout from '../../layout/SafeAreaLayout';
import { appSpacing } from '../../layout/appSpacing';
import { NavigationModal } from '../../navigation/NavigationModal';
import { SavedDailyReportBody } from '../../generatedReports/SavedDailyReportBody';
import type { ConversationReport } from '../../ragConversation/conversationReportTemplate';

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
        <MeasuredModalGeometry>
          <OverviewDailyReportModalFrame onClose={onClose}>
            {inlineClose => (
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
                  {inlineClose}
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
            )}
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
  readonly children: (inlineClose: ReactNode) => ReactNode;
}) {
  const rail = useMeasuredModalCloseRail(0);
  const label = t('dailyReport.overview.closeDetails');
  return (
    <View
      style={styles.window}
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}
    >
      <View style={[styles.window, rail?.content]}>
        {children(
          rail ? null : (
            <AppButton
              title={label}
              size="compact"
              variant="text"
              style={styles.close}
              onPress={onClose}
            />
          ),
        )}
      </View>
      {rail ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={onClose}
          style={[styles.railClose, rail.control]}
        >
          <AppSymbol name="xmark" size={20} />
        </Pressable>
      ) : null}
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
  readonly savedSources?: readonly DailyReportSourceRecord[];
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
  window: { flex: 1, backgroundColor: appColors.background },
  railClose: { alignItems: 'center', justifyContent: 'center' },
  content: { paddingVertical: appSpacing.lg },
  close: { alignSelf: 'flex-start' },
  subtitle: { color: appColors.secondary },
});
