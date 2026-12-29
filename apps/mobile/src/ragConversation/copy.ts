import { t } from '../i18n';
import type {
  RagConversationFailureKind,
  RagConversationOutcome,
} from './outcome';

/** Resolves UI copy for the current render and localizes the citation label around its ID. */
export function getRagConversationCopy() {
  return {
    title: t('ragConversation.title'),
    placeholder: t('ragConversation.placeholder'),
    send: t('ragConversation.send'),
    cancel: t('aiActivity.cancel'),
    cancelling: t('assistantAppearance.cancelling'),
    sessions: t('ragConversation.sessions'),
    newConversation: t('ragConversation.newConversation'),
    disclaimer: t('ragConversation.disclaimer'),
    loading: t('ragConversation.loading'),
    progressAnswer: t('ragConversation.progressAnswer'),
    progressRevisedAnswer: t('ragConversation.progressRevisedAnswer'),
    progressResearch: t('ragConversation.progressResearch'),
    progressLocalSearch: t('ragConversation.progressLocalSearch'),
    progressExternalSearch: t('ragConversation.progressExternalSearch'),
    progressEvidenceComplete: t('ragConversation.progressEvidenceComplete'),
    progressEvidenceFailed: t('ragConversation.progressEvidenceFailed'),
    progressEvidenceCancelled: t('ragConversation.progressEvidenceCancelled'),
    progressCancelled: t('ragConversation.progressCancelled'),
    progressInterrupted: t('ragConversation.progressInterrupted'),
    previewSaveFailed: t('ragConversation.previewSaveFailed'),
    noEvidence: t('ragConversation.noEvidence'),
    insufficient: t('ragConversation.insufficient'),
    unavailable: t('ragConversation.unavailable'),
    speakerUser: t('ragConversation.speakerUser'),
    unsavedAnswersRemain: () =>
      t('ragConversation.conversation.unsavedAnswersRemain'),
    source: (sourceId: string) => t('ragConversation.source', { sourceId }),
  };
}

/** Maps only typed failure categories to static recovery guidance; raw provider details stay private. */
export function getRagConversationFailureCopy(
  kind: RagConversationFailureKind,
): string {
  const keyByKind = {
    provider_authentication: 'ragConversation.failureAuthentication',
    provider_rate_limited: 'ragConversation.failureRateLimited',
    provider_configuration: 'ragConversation.failureProviderConfiguration',
    provider_catalog_refresh_required:
      'ragConversation.failureProviderCatalogRefresh',
    provider_output_length: 'ragConversation.failureOutputLength',
    provider_refused: 'ragConversation.failureProviderRefused',
    provider_unavailable: 'ragConversation.failureProviderUnavailable',
    apple_model_not_ready: 'provider.apple.modelNotReady',
    provider_internal: 'ragConversation.unavailable',
    provider_context_limit: 'ragConversation.possibilityContextLimit',
    required_evidence_tool_missing:
      'ragConversation.failureRequiredEvidenceTool',
    provider_response_malformed:
      'ragConversation.failureProviderResponseMalformed',
    consent_required: 'ragConversation.failureConsentRequired',
    overseas_transfer_unselected:
      'ragConversation.failureOverseasTransferUnselected',
    cancelled: 'ragConversation.failureCancelled',
    retrieval_failed: 'ragConversation.failureRetrieval',
    daily_report_retry_current: 'dailyReport.failure.retryCurrent',
    daily_report_sources_unavailable: 'dailyReport.failure.sourceUnavailable',
    validation_failed: 'ragConversation.failureValidation',
    stale_evidence: 'ragConversation.failureStaleEvidence',
    visit_no_appointment: 'ragConversation.failureVisitNoAppointment',
    visit_saved_unavailable: 'ragConversation.failureVisitSavedUnavailable',
    authored_memory_not_saved: 'historyDisplay.authoredMemoryNotSaved',
    answer_memory_not_saved: 'historyDisplay.answerMemoryNotSaved',
    protected_memory_not_saved: 'historyDisplay.protectedMemoryNotSaved',
    generated_report_unavailable: 'savedMemory.generatedReportUnavailable',
    health_summary_section_unverified:
      'savedMemory.generatedReportSectionUnverified',
    budget_exceeded: 'ragConversation.failureBudget',
    unavailable: 'ragConversation.unavailable',
  } as const satisfies Record<RagConversationFailureKind, string>;
  return t(keyByKind[kind]);
}

/** Tell the user what the save actually produced without discarding a valid reply. */
export function completionNotice(
  outcome: Extract<RagConversationOutcome, { status: 'answer' }>,
  retentionUnavailable?: boolean,
) {
  if (outcome.possibilityConversationOnly)
    return { error: t('ragConversation.failurePossibilityConversationOnly') };
  return retentionUnavailable &&
    !outcome.committedAnswerMemory &&
    !outcome.alreadySavedAnswerMemory
    ? { error: t('ragConversation.conversation.answerSaveSourceUnavailable') }
    : {};
}
