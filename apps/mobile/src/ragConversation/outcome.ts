import {
  possibilityAdministrativeCitation,
  possibilityAdministrativeOnly,
  possibilityUnverifiedIntake,
} from './possibilityClinicalRelevance';
import { t } from '../i18n';
import type { MultiAgentRunResult } from '@orot/agent-runtime';
import type { ProviderErrorCode } from '@orot/model-runtime';
import type { GroundedRagAnswer } from './task';
import type { VisitQuestionPreflightRecovery } from '../nextVisitQuestions/savedQuestionRecovery';

export type RagConversationFailureKind =
  | 'provider_authentication'
  | 'provider_rate_limited'
  | 'provider_configuration'
  | 'provider_catalog_refresh_required'
  | 'provider_refused'
  | 'provider_unavailable'
  | 'apple_model_not_ready'
  | 'provider_internal'
  | 'provider_context_limit'
  /** The selected records exceeded the app's existing pre-dispatch size check. */
  | 'selected_health_records_too_large'
  | 'provider_response_malformed'
  | 'provider_output_length'
  | 'required_evidence_tool_missing'
  | 'consent_required'
  /** Refused only because the overseas transfer row is not selected. */
  | 'overseas_transfer_unselected'
  | 'cancelled'
  | 'retrieval_failed'
  | 'daily_report_sources_unavailable'
  | 'daily_report_retry_current'
  | 'validation_failed'
  | 'stale_evidence'
  | 'visit_no_appointment'
  | 'visit_saved_unavailable'
  | 'protected_memory_not_saved'
  | 'generated_report_unavailable'
  | 'health_summary_section_unverified'
  | 'budget_exceeded'
  | 'unavailable';

/** Only a completed protected answer supplies this archive lookup identity. */
export type CommittedConversationCitations = {
  readonly target: import('./useArchivedCitationOpen').ArchivedCitationTarget;
  readonly citations: readonly import('./savedArchivedCitations').SavedArchivedCitation[];
};

export type RagConversationOutcome =
  | {
      readonly status: 'no_evidence';
      readonly visitEmptyScope?: 'recent_local_health';
    }
  | {
      readonly status: 'answer';
      readonly mediaConsentCurrent?: () => boolean;
      readonly answer: string;
      /** Issued by protected storage only after the exact generated original commits. */
      readonly committedPossibilityOriginal?: true;
      /** The transaction accepted a reply, not a requested report. */
      readonly possibilityConversationOnly?: true;
      /** The answer is a reply as well, but its save failed. */
      readonly possibilityUnsavedReply?: true;
      /** The model answered a report request but called its answer partial. */
      readonly possibilityPartial?: true;
      /** The transaction accepted a complete report that only display may use. */
      readonly committedOverviewPossibilityOriginal?: true;
      readonly committedRecordingCitations?: CommittedConversationCitations;
      /** What the model proposes to keep, change or remove. Never shown. */
      readonly changes?: readonly import('../memory/conversationChangeText').ProposedConversationChange[];
      /** Only the host’s committed local answer bookmark can set this receipt. */
      readonly committedAnswerMemory?: true;
      readonly alreadySavedAnswerMemory?: true;
      /** The app could not keep the answer or report that the person asked for. */
      readonly unsavedAnswerMemory?: true;
      /** The list identity of what the app just kept, for its status line. */
      readonly keptMemory?: string;
      /** The user named a stored original to save and there is none. */
      readonly missingSaveTarget?: true;
      readonly a2uiPresentation?: import('./conversationA2UI').ConversationA2UINode;
      readonly a2uiLocalDraft?: import('./conversationA2UILocalDraft').ConversationA2UILocalDraft;
      readonly dailyReport?: import('./conversationDisplayMessage').DisplayMessage['dailyReport'];
      readonly dailyReportSections?: import('./conversationDisplayMessage').DisplayMessage['dailyReportSections'];
      /** Display-only distinct stored sources, fixed when the answer was saved. */
      readonly savedCitationSourceCount?: number;
      readonly completion?: 'partial';
      readonly localClaimPassages?: readonly import('./localEvidenceClaims').LocalClaimPassage[];
      readonly citations: readonly import('@orot/agent-runtime').EvidenceReference[];
      /** Local input lineage may include sources omitted from visible citations. */
      readonly healthSources?: import('./conversationHealthDeletion').HealthSourceDependencies;
      /** Set only after the selected comparison is accepted by the stock retention owner. */
      readonly healthPatternResult?: true;
      readonly visitQuestions?: import('./conversationVisitQuestions').ConversationVisitQuestions;
    }
  | {
      readonly status: 'insufficient';
      readonly guidance?: 'visit_goal';
      readonly visitNoSupportedTopic?: never;
    }
  | {
      /** Exact terminal Home-button read found no useful topic, not no records. */
      readonly status: 'insufficient';
      readonly visitNoSupportedTopic: true;
      readonly guidance?: never;
    }
  | {
      readonly status: 'failure';
      readonly kind: RagConversationFailureKind;
      /** Final evidence admission rejected after dispatch: no opaque body may survive. */
      readonly discardUnverifiedDraft?: true;
      /** Safe retry, refresh, or evidence-review guidance for a saved-question preflight failure. */
      readonly visitQuestionRecovery?: VisitQuestionPreflightRecovery;
    }
  | { readonly status: 'unavailable' };

/** The app itself wrote this answer, after it handled a request to keep an
 * answer or a report. It rests on no source. */
export const answersKeepRequest = (outcome: RagConversationOutcome) =>
  outcome.status === 'answer' &&
  Boolean(
    outcome.committedAnswerMemory ||
    outcome.alreadySavedAnswerMemory ||
    outcome.unsavedAnswerMemory,
  );

/** Evidence rejection is terminal for opaque UI drafts, not for independent reviews. */
export function conversationEvidenceRejectsDraft(
  outcome: RagConversationOutcome,
) {
  return (
    outcome.status === 'failure' &&
    (outcome.kind === 'stale_evidence' ||
      outcome.discardUnverifiedDraft === true)
  );
}

/** Maps closed provider error codes without copying request or provider text into UI state. */
export function providerFailureKind(
  code: ProviderErrorCode | undefined,
): RagConversationFailureKind | undefined {
  switch (code) {
    case 'authentication_required':
    case 'credential_unavailable':
      return 'provider_authentication';
    case 'rate_limited':
      return 'provider_rate_limited';
    case 'invalid_provider':
    case 'invalid_request':
    case 'unsupported_capability':
    case 'unsupported_input':
    case 'duplicate_provider':
      return 'provider_configuration';
    case 'provider_catalog_refresh_required':
      return code;
    case 'safety_refusal':
      return 'provider_refused';
    case 'required_tool_missing':
      return 'required_evidence_tool_missing';
    case 'output_length_limit':
      return 'provider_output_length';
    case 'malformed_response':
      return 'provider_response_malformed';
    case 'report_context_limit':
    case 'context_limit':
      // Waiting cannot help a request that is too large, so every feature and
      // every model names that cause instead of asking to try again later.
      return 'provider_context_limit';
    case 'internal_error':
      // Keep identified processing failures distinct from generic workflow fallback.
      return 'provider_internal';
    case 'provider_unavailable':
      return 'provider_unavailable';
    default:
      return undefined;
  }
}

/** Converts workflow statuses to fixed recovery categories and keeps reasons private. */
export function failureFromWorkflow(
  result: Exclude<MultiAgentRunResult<GroundedRagAnswer>, { status: 'result' }>,
): RagConversationOutcome {
  if ('providerErrorCode' in result && result.providerErrorCode) {
    const kind = providerFailureKind(result.providerErrorCode);
    if (kind) return { status: 'failure', kind };
  }

  switch (result.status) {
    case 'needs_clarification':
      if (result.message === possibilityUnverifiedIntake)
        return {
          status: 'answer',
          answer: t('ragConversation.possibilityUnverifiedIntake'),
          citations: [],
        };
      if (result.message === possibilityAdministrativeCitation)
        return {
          status: 'answer',
          answer: t('ragConversation.possibilityAdministrativeCitation'),
          citations: [],
        };
      if (result.message === possibilityAdministrativeOnly)
        return {
          status: 'answer',
          answer: t('ragConversation.possibilityClinicalClarification'),
          citations: [],
        };
      return result.message === 'No current evidence is available.'
        ? { status: 'no_evidence' }
        : { status: 'insufficient' };
    case 'consent_required':
      return { status: 'failure', kind: 'consent_required' };
    case 'cancelled':
      return { status: 'failure', kind: 'cancelled' };
    case 'invalid_output':
      return { status: 'failure', kind: 'validation_failed' };
    case 'stale_evidence':
      return { status: 'failure', kind: 'stale_evidence' };
    case 'budget_exceeded':
      return { status: 'failure', kind: 'budget_exceeded' };
    case 'unavailable':
      return { status: 'failure', kind: 'unavailable' };
    default:
      return { status: 'failure', kind: 'unavailable' };
  }
}
