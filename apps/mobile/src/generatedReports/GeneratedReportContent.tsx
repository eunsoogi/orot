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
import { INCOMPLETE_SUMMARY_EVIDENCE_NOTE } from '../diseaseHypotheses/summaryPartialEvidence';
import type {
  GeneratedReportCitationSelection,
  GeneratedReportDetail,
} from './types';
import { SavedSummaryReviewWarnings } from '../diseaseHypotheses/SavedSummaryReviewWarnings';
import { ConversationReportText } from '../ragConversation/ConversationReportText';
import { ConversationSources } from '../ragConversation/ConversationSources';
import { SavedPossibilityNarrative } from '../ragConversation/SavedPossibilityNarrative';
import { savedPossibilityNarrativeParts } from '../ragConversation/savedPossibilityNarrativeParts';
import type { SavedArchivedCitation } from '../ragConversation/savedArchivedCitations';
import { GeneratedVisitQuestions } from './GeneratedVisitQuestions';

const doNotOpenLiveSource = () => {};

/** Preserve every saved narrative field and coverage warning without inventing live evidence links. */
export function GeneratedReportContent({
  detail,
  onOpenCitation,
  controlsDisabled,
  retainedPresentationCurrent,
  savedReader = false,
}: {
  readonly detail: GeneratedReportDetail;
  readonly controlsDisabled?: boolean;
  /** An exact Overview receipt may preserve mounted text through a foreground
   * round trip. Citation actions still require the live original. */
  readonly retainedPresentationCurrent?: () => boolean;
  /** A reading appearance only; links and access still belong to the route. */
  readonly savedReader?: boolean;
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
  const sources = detail.conversationSources;
  const report = detail.dailyReport ?? detail.conversationPossibility;
  // A stored structured analysis renders its own sections, whether it is a
  // symptom summary or a standalone Disease Possibility analysis.
  const summary =
    detail.analysis &&
    (detail.analysis.presentation === 'symptom_summary' ||
      detail.analysis.hypotheses.length > 0) &&
    detail.analysis;
  // A saved Health Record Summary reads in its own layout: its sections and
  // its saved sources below them. Other saved reports keep the shared look.
  const healthSummary = summary && summary.presentation === 'symptom_summary';
  const hasNarrative =
    report ||
    (summary
      ? summary.hypotheses.length > 0
      : !detail.visitQuestions && detail.paragraphs.length > 0);
  const savedDaily = detail.dailyReport && detail.savedDailySources;
  const body =
    savedDaily && detail.dailyReport ? (
      <SavedDailyReportBody
        report={detail.dailyReport}
        readingSurface={savedReader}
        {...savedDaily}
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
        evidenceCount={
          detail.dailyReport
            ? undefined
            : sources?.citations.length ||
              detail.possibilityEvidenceCount ||
              undefined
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
        // Only the Health Record Summary uses its reading layout.
        appearance={healthSummary ? 'healthSummary' : undefined}
        selectable
      />
    ) : detail.visitQuestions ? (
      <GeneratedVisitQuestions questions={detail.visitQuestions} />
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
  return (
    <View testID="generated-report-detail" style={reportReadingLayout.sections}>
      {detail.warning ? <AppText>{detail.warning}</AppText> : null}
      {detail.analysis?.omittedUnsupportedContent ? (
        <AppText>{OMITTED_SUMMARY_CONTENT_NOTE}</AppText>
      ) : null}
      {detail.analysis?.incompleteEvidence ? (
        <AppText>{INCOMPLETE_SUMMARY_EVIDENCE_NOTE}</AppText>
      ) : null}
      <SavedSummaryReviewWarnings current={detail.analysis?.savedSummary} />
      {savedReader && hasNarrative && !savedDaily ? (
        <SavedTemplateTextSurface>{body}</SavedTemplateTextSurface>
      ) : (
        body
      )}
      {!summary &&
        detail.analysis?.hypotheses.map((h, index) => (
          <AppText key={index}>
            {copy.evidenceCounts(
              h.title,
              h.supportingEvidence.length,
              h.contraryEvidence.length,
            )}
          </AppText>
        ))}
      {(detail.analysis || detail.dailyReport) && !sources ? (
        <AppText>{copy.sourceNavigationUnavailable}</AppText>
      ) : null}
      {sources && onOpenCitation ? (
        <ConversationSources
          testIDPrefix="generated-report-source"
          references={[]}
          onOpenSource={doNotOpenLiveSource}
          onLinkError={doNotOpenLiveSource}
          controlsDisabled={controlsDisabled}
          // Long saved source names wrap whole instead of one 210 pt line.
          wrap={Boolean(healthSummary)}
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
