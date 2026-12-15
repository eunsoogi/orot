import { reportReadingLayout } from '../layout/reportReadingLayout';
import { HealthSummarySections } from './HealthSummarySections';
import { readableHypothesis } from '../diseaseHypotheses/readableHypothesis';
import { useId, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { ConversationSources } from './ConversationSources';
import type { HealthSummaryResult } from './healthSummary';
import { OMITTED_SUMMARY_CONTENT_NOTE } from '../diseaseHypotheses/summaryPartialValidation';
import { t } from '../i18n';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appTypography } from '../layout/appTypography';

/** Show only the validated sections and their original source links. */
export function HealthSummaryCard({
  result,
  testIDPrefix,
  onOpenSource,
  onLinkError,
  onRetry,
  showCitations = true,
  presentation = 'conversation',
  openArchivedCitation,
  controlsDisabled = false,
  renderSavedSections,
  savedReader = false,
  showPeriod = true,
  retryFailed,
  readerFooter,
}: {
  result: HealthSummaryResult;
  testIDPrefix?: string;
  onOpenSource: (reference: EvidenceReference) => void;
  onLinkError: () => void;
  onRetry?: () => void;
  retryFailed?: boolean | undefined;
  showCitations?: boolean;
  controlsDisabled?: boolean;
  renderSavedSections?: (sections: ReactNode) => ReactNode;
  /** Share the saved Disease Possibility appearance only for admitted reading. */
  savedReader?: boolean;
  presentation?: 'conversation' | 'reader';
  /**
   * Show the look-up window line. At a Glance omits it; every other surface
   * (conversation, saved archive) keeps it. Only the display changes: the
   * stored `reference.window` still drives saving, sources, and re-reads.
   */
  showPeriod?: boolean;
  /**
   * Reader-only provenance. It joins the save status in one compact metadata
   * group after the body, like the Memory detail's saved information, so the
   * end of the body and its origin can be read together at large text.
   */
  readerFooter?: ReactNode;
  openArchivedCitation?: (
    citation: import('./savedArchivedCitations').SavedArchivedCitation,
  ) => void;
}) {
  const instanceId = useId();
  const identity = testIDPrefix ?? `health-summary-${instanceId}`;
  const { window } = result.reference;
  // Archived bodies remain historical; this flag only applies to live evidence reuse.
  const saved = result.analysis.savedSummary;
  const savedReading =
    presentation === 'reader' &&
    saved?.status === 'saved' &&
    renderSavedSections !== undefined;
  const sections = (
    <HealthSummarySections
      sections={
        savedReading
          ? result.analysis.hypotheses.map(readableHypothesis)
          : result.analysis.hypotheses
      }
      appearance={savedReading && savedReader ? 'savedReader' : 'healthSummary'}
      bodyTestIDPrefix={presentation === 'reader' ? testIDPrefix : undefined}
      evidenceCounts={result.archivedSectionEvidenceCounts}
      selectable={savedReading}
      // Only a saved summary is a success; an unsaved or failed save keeps the
      // plain sections next to its save status and retry.
      success={saved?.status === 'saved'}
      renderSectionTail={
        showCitations
          ? (section, index) => (
              <ConversationSources
                testIDPrefix={`${identity}-section-${index}`}
                archived={
                  result.archivedSectionCitations && openArchivedCitation
                    ? {
                        citations: result.archivedSectionCitations[index] ?? [],
                        open: openArchivedCitation,
                      }
                    : undefined
                }
                references={[
                  ...section.supportingEvidence,
                  ...section.contraryEvidence,
                ]}
                onOpenSource={onOpenSource}
                onLinkError={onLinkError}
                controlsDisabled={controlsDisabled}
                // Full source names wrap at the section's left edge.
                wrap
              />
            )
          : undefined
      }
    />
  );
  const groupedFooter = presentation === 'reader' ? readerFooter : undefined;
  const saveStatus = (
    <AppText
      style={groupedFooter ? styles.metadataStatus : undefined}
      testID="health-summary-save-status"
    >
      {saved?.status === 'saved'
        ? saved.sourceChanged && !result.archivedSummaryRevision
          ? t('ragConversation.conversation.healthSummary.sourceChanged')
          : t('ragConversation.conversation.healthSummary.saved')
        : saved?.status === 'source_unavailable'
          ? t('ragConversation.conversation.healthSummary.sourceUnavailable')
          : saved?.status === 'failed'
            ? t('ragConversation.conversation.healthSummary.saveFailed')
            : t('ragConversation.conversation.healthSummary.saveStatusUnknown')}
    </AppText>
  );
  return (
    <View
      style={[
        reportReadingLayout.sections,
        presentation === 'conversation' && styles.card,
      ]}
      testID="health-summary-card"
    >
      {presentation === 'conversation' ? (
        <AppText style={styles.title}>
          {t('ragConversation.conversation.healthSummary.title')}
        </AppText>
      ) : null}
      {showPeriod ? (
        <AppText testID="health-summary-period">
          {t('ragConversation.conversation.healthSummary.dateRange', {
            from: window.fromInclusive,
            to: window.toExclusive,
            timeZone: window.timeZone,
          })}
        </AppText>
      ) : null}
      {result.analysis.omittedUnsupportedContent ? (
        <AppText accessibilityRole="alert" testID="health-summary-omitted">
          {OMITTED_SUMMARY_CONTENT_NOTE}
        </AppText>
      ) : null}
      {saved?.status === 'saved'
        ? saved.contentReviewIssues?.map(issue => (
            <AppText key={issue} accessibilityRole="alert">
              {issue === 'prescription'
                ? t(
                    'ragConversation.conversation.healthSummary.prescriptionReview',
                  )
                : issue === 'sleep_count'
                  ? t(
                      'ragConversation.conversation.healthSummary.sleepCountReview',
                    )
                  : issue === 'sleep_duration'
                    ? t(
                        'ragConversation.conversation.healthSummary.sleepDurationReview',
                      )
                    : t(
                        'ragConversation.conversation.healthSummary.stepCountReview',
                      )}
            </AppText>
          ))
        : null}
      {renderSavedSections && result.analysis.hypotheses.length
        ? renderSavedSections(sections)
        : sections}
      {groupedFooter ? (
        <View style={styles.metadata} testID="health-summary-metadata">
          {saveStatus}
          {groupedFooter}
        </View>
      ) : (
        saveStatus
      )}
      {saved && saved.status !== 'saved' && retryFailed ? (
        <AppText accessibilityLiveRegion="polite">
          {t('ragConversation.conversation.healthSummary.retryFailed')}
        </AppText>
      ) : null}
      {saved && saved.status !== 'saved' && onRetry ? (
        <Pressable
          accessibilityRole="button"
          testID="health-summary-retry"
          disabled={controlsDisabled}
          accessibilityState={{ disabled: controlsDisabled }}
          onPress={() => {
            if (!controlsDisabled) onRetry();
          }}
          style={styles.retry}
        >
          <AppText>
            {t('ragConversation.conversation.healthSummary.retrySave')}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: appSpacing.lg,
    borderRadius: appRadii.lg,
    backgroundColor: appColors.surface,
  },
  title: { fontWeight: '600' },
  retry: { minHeight: 44, justifyContent: 'center' },
  // One hairline starts the saved information; its rows sit close together.
  metadata: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: appColors.border,
    paddingTop: appSpacing.md,
    gap: appSpacing.xs,
    minWidth: 0,
  },
  metadataStatus: { ...appTypography.subheadStrong, color: appColors.text },
});
