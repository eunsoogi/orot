import { reportReadingLayout } from '../layout/reportReadingLayout';
import { StyleSheet, View } from 'react-native';
import { SavedTemplateTextSurface } from '../layout/SavedTemplateTextSurface';
import { GeneratedReportContent } from '../generatedReports/GeneratedReportContent';
import { GeneratedVisitQuestionPreview } from './GeneratedVisitQuestionPreview';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { HealthSummaryCard } from '../ragConversation/HealthSummaryCard';
import type { HealthSummaryResult } from '../ragConversation/healthSummary';
import type { HistoricalBookmarkedHealthSummary } from '../storage/bookmarkedHistoricalHealthSummary';
import type { GeneratedReportDetail } from '../generatedReports/types';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export type SavedGeneratedReportKind =
  | 'health_summary'
  | 'health_summary_section'
  | 'disease_possibilities'
  | 'conversation_disease_possibilities'
  | 'visit_questions';

export type SavedGeneratedReportProjection =
  | string
  | {
      readonly bookmarkedVisitQuestions: readonly {
        id: string;
        questionText: string;
        rationale: string;
      }[];
    }
  | HealthSummaryResult
  | HistoricalBookmarkedHealthSummary
  | GeneratedReportDetail
  | null
  | undefined;

export function SavedGeneratedReportBody({
  reportKind,
  result,
  failed = false,
}: {
  reportKind?: SavedGeneratedReportKind;
  result: SavedGeneratedReportProjection;
  /** The last read failed, which says nothing about the original. */
  failed?: boolean;
}) {
  const origin = (grouped: boolean) => (
    <AppText
      style={[styles.origin, !grouped && styles.separateOrigin]}
      testID="saved-generated-report-origin"
    >
      {t('savedMemory.generatedReportOrigin')}
    </AppText>
  );
  const healthSummary =
    !!result &&
    typeof result !== 'string' &&
    !('bookmarkedVisitQuestions' in result) &&
    !('paragraphs' in result);
  return (
    <View
      style={reportReadingLayout.sections}
      testID="saved-generated-report-detail"
    >
      <AppText accessibilityRole="header" style={styles.title}>
        {t(
          reportKind === 'health_summary_section'
            ? 'savedMemory.generatedReportHealthSummarySection'
            : reportKind === 'health_summary'
              ? 'savedMemory.generatedReportHealthSummary'
              : reportKind === 'disease_possibilities' ||
                  reportKind === 'conversation_disease_possibilities'
                ? 'savedMemory.generatedReportDiseasePossibilities'
                : reportKind === 'visit_questions'
                  ? 'savedMemory.generatedReportVisitQuestions'
                  : 'savedMemory.generatedReportDaily',
        )}
      </AppText>
      {failed ? (
        <AppText accessibilityRole="alert">{t('savedMemory.failed')}</AppText>
      ) : result === undefined ? (
        <AppText>{t('savedMemory.loading')}</AppText>
      ) : !result ? (
        <AppText accessibilityRole="alert">
          {t('savedMemory.generatedReportUnavailable')}
        </AppText>
      ) : typeof result === 'string' ? (
        <SavedTemplateTextSurface>
          <AppText selectable>{result}</AppText>
        </SavedTemplateTextSurface>
      ) : 'bookmarkedVisitQuestions' in result ? (
        <GeneratedVisitQuestionPreview
          questions={result.bookmarkedVisitQuestions}
        />
      ) : 'paragraphs' in result ? (
        <GeneratedReportContent detail={result} savedReader />
      ) : (
        <>
          <HealthSummaryCard
            result={result}
            testIDPrefix="saved-health-summary"
            presentation="reader"
            renderSavedSections={sections => (
              <SavedTemplateTextSurface>{sections}</SavedTemplateTextSurface>
            )}
            showCitations={false}
            onOpenSource={() => {}}
            onLinkError={() => {}}
            readerFooter={origin(true)}
          />
        </>
      )}
      {healthSummary ? null : origin(false)}
    </View>
  );
}

const styles = StyleSheet.create({
  title: {
    fontSize: appFontSizes.title3,
    lineHeight: appLineHeights.title2,
    fontWeight: '600',
    color: appColors.text,
  },
  separateOrigin: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: appColors.border,
    paddingTop: appSpacing.md,
  },
  origin: {
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
    color: appColors.secondary,
  },
});
