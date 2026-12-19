import { stableEvidenceReference } from '../../aiFeatures/integration/stableEvidenceReference';
import { hasUnsupportedDateOrValue } from './questionFacts';
import { observeVisitEvidencePhase } from './evidencePhaseDiagnostics';
import type {
  EvidenceCoverage,
  MultiAgentRunResult,
} from '@orot/agent-runtime';
import { providerDiagnostic } from '../../providers/diagnostics';
import type { VisitQuestionEvidenceAliases } from './evidenceAliases';
import { validateVisitQuestionPresentation } from './presentation';
import { acceptsVisitCitationMirror } from './visitCitationMirror';
import type {
  VisitQuestionCandidate,
  VisitQuestionEvidenceItem,
  VisitQuestionTaskResult,
} from './taskContract';
import type { VisitQuestionContextResult } from './evidenceService';
import { t } from '../../i18n';

type ReadyContext = Extract<VisitQuestionContextResult, { status: 'ready' }>;

export type VisitQuestionWorkflowResult =
  | {
      readonly status: 'ready';
      readonly questions: readonly VisitQuestionCandidate[];
      readonly appointmentContext: ReadyContext['appointmentContext'];
      readonly memoryStatus: ReadyContext['evidence']['memoryStatus'];
      /** Local sources the runtime marked unreadable; the app names them beside the card. */
      readonly unreadCoverage?: readonly EvidenceCoverage[];
    }
  | {
      readonly status:
        | 'needs_clarification'
        | 'refresh_required'
        | 'rejected_output'
        | 'unavailable'
        | 'budget_exceeded';
      readonly providerErrorCode?: import('@orot/model-runtime').ProviderErrorCode;
      readonly message: string;
      readonly memoryStatus: ReadyContext['evidence']['memoryStatus'];
    }
  | { readonly status: 'provider_selection_required' }
  | { readonly status: 'provider_unavailable'; readonly message: string }
  | { readonly status: 'consent_required'; readonly message: string }
  | { readonly status: 'cancelled' };

const SAFE_FAILURE_MESSAGE_KEYS = {
  needs_clarification:
    'visitQuestions.workflowResults.failure.needsClarification',
  stale_evidence: 'visitQuestions.workflowResults.failure.staleEvidence',
  invalid_output: 'visitQuestions.workflowResults.failure.invalidOutput',
  budget_exceeded: 'visitQuestions.workflowResults.failure.budgetExceeded',
  unavailable: 'visitQuestions.generation.unavailable',
} as const;

/** Restores exact citations and maps runtime failures to app-owned localized copy. */
export async function mapVisitQuestionWorkflowResult(input: {
  readonly result: MultiAgentRunResult<VisitQuestionTaskResult>;
  readonly aliases: VisitQuestionEvidenceAliases;
  readonly prepared: ReadyContext;
  readonly presetRequest?: string;
  readonly remoteProcessing?: boolean;
}): Promise<VisitQuestionWorkflowResult> {
  const { result, aliases, prepared } = input;
  if (result.status === 'cancelled') return { status: 'cancelled' };
  if (result.status === 'consent_required') {
    return {
      status: 'consent_required',
      message: t('visitQuestions.workflowResults.consentRequired'),
    };
  }
  if (result.status !== 'result') {
    // Provider error codes are safe classifications; never display provider-supplied error text.
    const code =
      result.status === 'unavailable' ? result.providerErrorCode : undefined;
    const providerMessage =
      code === 'provider_catalog_refresh_required'
        ? t('ragConversation.failureProviderCatalogRefresh')
        : code === 'context_limit'
          ? t('ragConversation.possibilityContextLimit')
          : code === 'output_length_limit'
            ? t('ragConversation.failureOutputLength')
            : code === 'safety_refusal'
              ? t('ragConversation.failureProviderRefused')
              : code === 'unsupported_capability' ||
                  code === 'unsupported_input'
                ? t('ragConversation.failureProviderConfiguration')
                : code === 'provider_unavailable'
                  ? t('visitQuestions.workflow.providerUnavailable')
                  : undefined;
    const messageKey =
      SAFE_FAILURE_MESSAGE_KEYS[
        result.status as keyof typeof SAFE_FAILURE_MESSAGE_KEYS
      ] ?? SAFE_FAILURE_MESSAGE_KEYS.unavailable;
    const validatedClarificationMessage =
      result.status === 'needs_clarification' &&
      'message' in result &&
      typeof result.message === 'string' &&
      result.message.trim().length > 0
        ? result.message
        : undefined;
    // The runtime adds message only after the task validator approves clarification copy.
    const message =
      validatedClarificationMessage ?? providerMessage ?? t(messageKey);
    return {
      status:
        result.status === 'needs_clarification'
          ? 'needs_clarification'
          : result.status === 'invalid_output'
            ? 'rejected_output'
            : result.status === 'stale_evidence'
              ? 'refresh_required'
              : result.status === 'budget_exceeded'
                ? 'budget_exceeded'
                : 'unavailable',
      message,
      ...('providerErrorCode' in result && result.providerErrorCode
        ? { providerErrorCode: result.providerErrorCode }
        : {}),
      memoryStatus: prepared.evidence.memoryStatus,
    };
  }
  if (result.value.status === 'needs_clarification') {
    return {
      status: 'needs_clarification',
      message: result.value.message,
      memoryStatus: prepared.evidence.memoryStatus,
    };
  }

  // The on-device graph already binds the envelope. Only independently
  // revalidated question citations are presented; keep the existing remote policy.
  if (
    input.remoteProcessing !== false &&
    !acceptsVisitCitationMirror(
      result.value.questions,
      result.citations,
      input.presetRequest,
    )
  ) {
    // Keep an envelope union mismatch distinct from a valid reference the alias map cannot restore.
    providerDiagnostic('visit', 'validation', 'task_envelope_citations');
    return {
      status: 'rejected_output',
      message: t(SAFE_FAILURE_MESSAGE_KEYS.invalid_output),
      memoryStatus: prepared.evidence.memoryStatus,
    };
  }

  const generatedContext: VisitQuestionEvidenceItem[] = [];
  for (const reference of result.checkpoint.evidenceReferences) {
    if (reference.sourceKind !== 'generated_artifact') continue;
    const original = aliases.originalOf(reference);
    if (!original)
      return {
        status: 'rejected_output',
        message: t(SAFE_FAILURE_MESSAGE_KEYS.invalid_output),
        memoryStatus: prepared.evidence.memoryStatus,
      };
    generatedContext.push(original);
  }
  const questions: VisitQuestionCandidate[] = [];
  for (const question of result.value.questions) {
    const citations = new Map<string, VisitQuestionEvidenceItem>();
    const unchanged: VisitQuestionEvidenceItem[] = [];
    let projected = false;
    for (const reference of question.citations) {
      const original = aliases.originalOf(reference);
      if (!original) {
        // Distinguish post-validation alias restoration from a rejected citation at validation time.
        providerDiagnostic('visit', 'workflow', 'task_citations');
        return {
          status: 'rejected_output',
          message: t(SAFE_FAILURE_MESSAGE_KEYS.invalid_output),
          memoryStatus: prepared.evidence.memoryStatus,
        };
      }
      const key = stableEvidenceReference(original);
      if (aliases.isPeriodProjection?.(reference)) {
        const canonical = await prepared.reloadPersonalEvidence(original);
        if (!canonical || stableEvidenceReference(canonical) !== key)
          return {
            status: 'refresh_required',
            message: t(SAFE_FAILURE_MESSAGE_KEYS.stale_evidence),
            memoryStatus: prepared.evidence.memoryStatus,
          };
        projected = true;
        citations.set(key, canonical);
      } else {
        unchanged.push(original);
        if (!citations.has(key)) citations.set(key, original);
      }
    }
    const restored = projected ? [...citations.values()] : unchanged;
    if (
      projected &&
      hasUnsupportedDateOrValue(
        `${question.questionText} ${question.rationale}`,
        restored,
        prepared.appointment.effectiveAt,
      )
    )
      return {
        status: 'rejected_output',
        message: t(SAFE_FAILURE_MESSAGE_KEYS.invalid_output),
        memoryStatus: prepared.evidence.memoryStatus,
      };
    questions.push({
      ...question,
      citations: restored,
      ...(generatedContext.length
        ? { generatedArtifactContext: generatedContext }
        : {}),
    });
  }
  const presentation = await observeVisitEvidencePhase(
    'evidence_presentation',
    () =>
      validateVisitQuestionPresentation(
        { status: 'suggestions', questions },
        prepared.revalidateEvidence,
      ),
  );
  if (presentation.status !== 'ready') {
    if (presentation.status === 'refresh_required') {
      // Recheck freshness after runtime completion before exposing a reviewable draft.
      providerDiagnostic('visit', 'workflow', 'stale_evidence');
    }
    return {
      status: presentation.status,
      message: presentation.message,
      memoryStatus: prepared.evidence.memoryStatus,
    };
  }
  return {
    status: 'ready',
    questions: presentation.questions,
    appointmentContext: prepared.appointmentContext,
    memoryStatus: prepared.evidence.memoryStatus,
    // The runtime admits this marker only for validated local read failures.
    unreadCoverage: result.coverage.filter(entry => entry.unavailable === true),
  };
}
