import {
  dailyReportDisplayTakeaway,
  withDailyReportDisplayHeading,
} from '../aiFeatures/integration/dailyReportDisplayCopy';
import { SavedHealthPatternMessage } from '../ragConversation/SavedHealthPatternMessage';
import { t } from '../i18n';
import { DailyReportSourceLinks } from '../aiFeatures/integration/DailyReportSourceLinks';
import { SavedDailyReportBody } from './SavedDailyReportBody';
import { reportReadingLayout } from '../layout/reportReadingLayout';
import { View } from 'react-native';
import { SavedTemplateTextSurface } from '../layout/SavedTemplateTextSurface';
import { generatedReportCopy as copy } from './text';
import { HealthSummarySections } from '../ragConversation/HealthSummarySections';
import { readableHypothesis } from '../diseaseHypotheses/readableHypothesis';
import { AppText } from '../layout/AppText';
import { AiResponseText } from '../layout/AiResponseText';
import { OMITTED_SUMMARY_CONTENT_NOTE } from '../diseaseHypotheses/summaryPartialValidation';
import type {
  GeneratedReportCitationSelection,
  GeneratedReportDetail,
  SavedVisitSourceTarget,
} from './types';
import { SavedSummaryReviewWarnings } from '../diseaseHypotheses/SavedSummaryReviewWarnings';
import { ConversationPhotosUsed } from '../diseaseHypotheses/ConversationPhotosUsed';
import { ConversationReportText } from '../ragConversation/ConversationReportText';
import { ConversationSources } from '../ragConversation/ConversationSources';
import { SavedPossibilityNarrative } from '../ragConversation/SavedPossibilityNarrative';
import { savedPossibilityNarrativeParts } from '../ragConversation/savedPossibilityNarrativeParts';
import type { SavedArchivedCitation } from '../ragConversation/savedArchivedCitations';
import { GeneratedVisitQuestions } from './GeneratedVisitQuestions';
import { SavedVisitQuestionNotes } from './SavedVisitQuestionNotes';

const doNotOpenLiveSource = () => {};

/** Preserve every saved narrative field and coverage warning without inventing live evidence links. */
export function GeneratedReportContent({
  detail,
  onOpenCitation,
  onOpenVisitSource,
  controlsDisabled,
  retainedPresentationCurrent,
  savedReader = false,
  showPossibilityDocumentNotice = true,
}: {
  readonly detail: GeneratedReportDetail;
  readonly controlsDisabled?: boolean;
  /** An exact Overview receipt may preserve mounted text through a foreground
   * round trip. Citation actions still require the live original. */
  readonly retainedPresentationCurrent?: () => boolean;
  /** A reading appearance only; links and access still belong to the route. */
  readonly savedReader?: boolean;
  readonly showPossibilityDocumentNotice?: boolean;
  readonly onOpenVisitSource?: (target: SavedVisitSourceTarget) => void;
  readonly onOpenCitation?: (
    selection: GeneratedReportCitationSelection,
    citation: SavedArchivedCitation,
  ) => void;
}) {
  if (
    detail.possibilityOriginalCurrent?.() === false &&
    retainedPresentationCurrent?.() !== true
  )
    return null;
  // A retained body can still be readable after its source owner retires.
  const sources =
    detail.possibilityOriginalCurrent?.() === false
      ? undefined
      : detail.conversationSources;
  const report = detail.dailyReport
    ? withDailyReportDisplayHeading(
        detail.dailyReport,
        dailyReportDisplayTakeaway(detail.dailyReportIdentity),
      )
    : detail.conversationPossibility;
  // A stored structured analysis renders its own sections, whether it is a
  // symptom summary or a standalone Disease Possibility analysis.
  const summary =
    detail.analysis &&
    (detail.analysis.presentation === 'symptom_summary' ||
      detail.analysis.hypotheses.length > 0) &&
    detail.analysis;
  // A Health Record Summary keeps its own structured sections and saved sources.
  const healthSummary = summary && summary.presentation === 'symptom_summary';
  const hasNarrative =
    report ||
    (summary
      ? summary.hypotheses.length > 0
      : !detail.visitQuestions && detail.paragraphs.length > 0);
  const savedDaily = detail.dailyReport && detail.savedDailySources;
  const dailySource = detail.savedDailySource;
  const dailyLinks =
    dailySource?.resolve &&
    dailySource.claim &&
    dailySource.actionCurrent &&
    dailySource.open &&
    dailySource;
  const body =
    savedDaily && report ? (
      <SavedDailyReportBody
        report={report}
        readingSurface={savedReader}
        {...savedDaily}
        showSourceMetadata={
          !dailyLinks && (!sources?.citations.length || !onOpenCitation)
        }
        paragraphTestIDPrefix="generated-report-paragraph"
        testID="generated-report-conversation-template"
      />
    ) : report ? (
      <ConversationReportText
        report={report}
        testID="generated-report-conversation-template"
        showTitle={false}
        appearance={savedReader ? 'savedReader' : undefined}
        paragraphTestIDPrefix={
          detail.dailyReport ? 'generated-report-paragraph' : undefined
        }
      />
    ) : summary ? (
      <HealthSummarySections
        sections={summary.hypotheses.map(readableHypothesis)}
        // A Disease Possibility analysis keeps the Records paragraph IDs it had
        // as plain paragraphs; a symptom summary never had them.
        paragraphTestIDPrefix={
          summary.presentation === 'symptom_summary'
            ? undefined
            : 'generated-report-paragraph'
        }
        appearance={
          healthSummary
            ? savedReader
              ? 'savedReader'
              : 'healthSummary'
            : undefined
        }
        selectable
      />
    ) : detail.healthPattern ? (
      <SavedHealthPatternMessage result={detail.healthPattern} />
    ) : detail.visitQuestions ? (
      <GeneratedVisitQuestions
        questions={detail.visitQuestions}
        disabled={controlsDisabled}
        onOpenSource={onOpenVisitSource}
      />
    ) : (
      detail.paragraphs.map((text, index) => {
        const id = `generated-report-paragraph-${index}`;
        const parts = detail.savedPossibilityNarrative
          ? savedPossibilityNarrativeParts(text)
          : undefined;
        return parts ? (
          <SavedPossibilityNarrative key={index} testID={id} parts={parts} />
        ) : (
          <AiResponseText key={index} testID={id}>
            {text}
          </AiResponseText>
        );
      })
    );
  const newDocumentNotice = t('medicalDocument.examDate.newReportDocument');
  return (
    <View testID="generated-report-detail" style={reportReadingLayout.sections}>
      {detail.warning ? <AppText>{detail.warning}</AppText> : null}
      {detail.analysis?.omittedUnsupportedContent ? (
        <AppText>{OMITTED_SUMMARY_CONTENT_NOTE}</AppText>
      ) : null}
      <SavedSummaryReviewWarnings current={detail.analysis?.savedSummary} />
      {showPossibilityDocumentNotice &&
      detail.documentNotices?.includes(newDocumentNotice) ? (
        <AppText testID="saved-possibility-new-document">
          {newDocumentNotice}
        </AppText>
      ) : null}
      {savedReader && hasNarrative && !savedDaily ? (
        <SavedTemplateTextSurface>{body}</SavedTemplateTextSurface>
      ) : (
        body
      )}
      {detail.visitQuestionNotes ? (
        <SavedVisitQuestionNotes
          notes={detail.visitQuestionNotes}
          testIDPrefix="generated-report"
        />
      ) : null}
      {showPossibilityDocumentNotice && detail.conversationPossibility
        ? detail.documentPartialPageNotices?.map((line, index) => (
            <AppText
              key={index}
              testID={`saved-possibility-partial-page-notice-${index}`}
            >
              {line}
            </AppText>
          ))
        : null}
      <ConversationPhotosUsed
        analysis={detail.analysis}
        archived={detail.archivedPossibilityPhotos}
        disabled={controlsDisabled}
        lines={detail.analysis?.conversationPhotos}
      />
      {(detail.analysis || detail.dailyReport) && !sources && !dailyLinks ? (
        <AppText>{copy.sourceNavigationUnavailable}</AppText>
      ) : null}
      {dailyLinks ? (
        <DailyReportSourceLinks
          {...dailyLinks.target.savedDailyReport}
          resolve={dailyLinks.resolve}
          sourceAvailable={dailyLinks.availability}
          allowAction={dailyLinks.actionCurrent}
          allowPresentation={dailyLinks.presentationCurrent}
          controlsDisabled={controlsDisabled}
          onStale={() => dailyLinks.retire?.()}
          onOpen={reference => {
            if (!dailyLinks.actionCurrent?.()) return;
            const selection = dailyLinks.claim?.(reference, dailyLinks.target);
            if (selection) dailyLinks.open?.(selection);
          }}
          testIDPrefix="generated-report-source"
          overview
        />
      ) : null}
      {sources?.consulted && onOpenCitation ? (
        <AppText accessibilityRole="header">
          {t('ragConversation.possibility.consultedSources')}
        </AppText>
      ) : null}
      {sources && onOpenCitation ? (
        <ConversationSources
          testIDPrefix="generated-report-source"
          references={[]}
          onOpenSource={doNotOpenLiveSource}
          onLinkError={doNotOpenLiveSource}
          controlsDisabled={controlsDisabled}
          wrap
          archived={{
            citations: sources.citations,
            open: citation => {
              if (detail.possibilityOriginalCurrent?.() === false) return;
              return onOpenCitation(
                { target: sources.target, ordinal: citation.ordinal },
                citation,
              );
            },
          }}
        />
      ) : null}
    </View>
  );
}
