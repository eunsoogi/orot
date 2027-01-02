import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import type {
  RagConversationObserver,
  RagConversationOutcome,
} from '../../ragConversation/service';
import {
  directOverviewVisitRequestText,
  type ConversationEntryContext,
} from './conversationIntent';
import type { AiFeatureServices } from './featureServices';
import type { SelectedAiResolution } from './provider';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { generateConversationVisitQuestions } from './conversationVisitQuestions';
import { defaultVisitQuestionRouteOperations } from './visitQuestionsRouteOperations';
import { operationRunId } from './featureRunIdentity';
import { createConversationVisitToolSource } from './conversationVisitToolSource';
import { prepareConversationVisitRetention } from './prepareConversationVisitRetention';
import { scopedConversationRetentionTurn } from '../../ragConversation/scopedConversationRetention';
import { RetainedSourceInvalidError } from './retainedSourceError';
import { t } from '../../i18n';
import { providerFailureKind } from '../../ragConversation/outcome';
import { stableEvidenceReference } from './stableEvidenceReference';
import { noticesBelowAnswer } from '../../nextVisitQuestions/questionListNotes';
import { withUnreadSourceNotice } from '../../ragConversation/unreadSourceNotice';
import { NO_SUPPORTED_OVERVIEW_VISIT_TOPIC } from '../../agent/visitQuestions/completeOverviewVisitContract';

/** Retain visit references while exposing reason-coded saved-question recovery to conversation surfaces. */
export function createConversationVisitTurn(deps: {
  readonly loadLocalData: () => Promise<AiFeatureLocalData>;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly loadSaved: AiFeatureServices['loadSavedVisitQuestions'];
  readonly generatedArtifactTools?: AiFeatureServices['generatedArtifactTools'];
  readonly registerSource: AiFeatureServices['registerVisitQuestionSource'];
}) {
  const run = async (input: {
    readonly question: string;
    readonly context?: ConversationEntryContext;
    readonly signal: AbortSignal;
    readonly observer?: RagConversationObserver;
    readonly resolveSelectedAi: () => Promise<SelectedAiResolution>;
    readonly consent?: ExecutionConsentPort;
    readonly confirmConsent: (
      request: OutboundProcessingRequest,
    ) => Promise<boolean>;
  }): Promise<RagConversationOutcome> => {
    const ownerKey = `${input.observer?.conversationScope ?? 'conversation'}:${operationRunId()}`;
    const directOverview =
      input.context?.intent === 'visit-questions' &&
      !!input.context.appointmentId &&
      input.context.directOverviewVisitRequest === true;
    const result = await generateConversationVisitQuestions({
      ownerKey,
      directOverview,
      appointmentId: input.context?.appointmentId,
      request: directOverview
        ? directOverviewVisitRequestText(input.question)
        : input.question,
      operations: defaultVisitQuestionRouteOperations,
      loadSaved: deps.loadSaved,
      resolveSelectedAi: input.resolveSelectedAi,
      generatedArtifactTools: deps.generatedArtifactTools,
      confirmConsent: input.confirmConsent,
      consent: input.consent,
      isCurrentOwner: () => !input.signal.aborted,
      signal: input.signal,
      registerToolSource: createConversationVisitToolSource(
        deps.registry,
        deps.registerSource,
      ),
      observer: {
        expectedConversationModel: input.observer?.expectedConversationModel,
        onReviewedOpening: input.observer?.onReviewedOpening,
        suppressContextualOpening: input.observer?.suppressContextualOpening,
        // Do not manufacture a lifecycle observer for non-conversation callers.
        ...(input.observer?.onExecutionState
          ? {
              onExecutionState: (state: 'working' | 'local' | 'decision') => {
                if (!input.signal.aborted)
                  input.observer?.onExecutionState?.(state);
              },
            }
          : {}),
        ...(input.observer?.onProviderReceipt
          ? {
              onProviderReceipt: (receipt: 'accepted' | 'response_started') => {
                if (!input.signal.aborted)
                  input.observer?.onProviderReceipt?.(receipt);
              },
            }
          : {}),
        onTaskStreamEvent: event => {
          if (!input.signal.aborted) input.observer?.onTaskStreamEvent?.(event);
        },
        onProgress: event => {
          if (!input.signal.aborted) input.observer?.onProgress?.(event);
        },
        onToolEvent: event => {
          if (!input.signal.aborted || event.status === 'cancelled')
            input.observer?.onToolEvent?.(event);
        },
      },
    });
    if (result.status !== 'ready') {
      if (result.status === 'no_evidence')
        return {
          status: 'no_evidence',
          ...(directOverview &&
          'emptyScope' in result &&
          result.emptyScope === 'recent_local_health'
            ? { visitEmptyScope: result.emptyScope }
            : {}),
        };
      // Clarification can be about the purpose of the visit even with valid records.
      // Retain only an app-owned guidance key, never the provider's prose.
      if (result.status === 'needs_clarification') {
        if (input.signal.aborted)
          return { status: 'failure', kind: 'cancelled' };
        if (directOverview)
          return result.message === NO_SUPPORTED_OVERVIEW_VISIT_TOPIC
            ? { status: 'insufficient', visitNoSupportedTopic: true }
            : { status: 'failure', kind: 'validation_failed' };
        try {
          await input.observer?.onLocalVisitClarification?.(input.signal);
        } catch {
          if (input.signal.aborted)
            return { status: 'failure', kind: 'cancelled' };
          input.observer?.onRetentionFailure?.();
        }
        return { status: 'insufficient', guidance: 'visit_goal' };
      }
      const providerKind =
        'providerErrorCode' in result
          ? providerFailureKind(result.providerErrorCode)
          : undefined;
      const kind =
        providerKind ??
        ('recordsUnread' in result && result.recordsUnread
          ? ('retrieval_failed' as const)
          : undefined) ??
        (result.status === 'cancelled'
          ? 'cancelled'
          : result.status === 'no_appointment'
            ? 'visit_no_appointment'
            : result.status === 'saved_unavailable'
              ? 'visit_saved_unavailable'
              : result.status === 'provider_unavailable'
                ? 'provider_unavailable'
                : result.status === 'consent_required'
                  ? 'consent_required'
                  : result.status === 'appointment_changed' ||
                      result.status === 'refresh_required'
                    ? 'stale_evidence'
                    : result.status === 'budget_exceeded'
                      ? 'budget_exceeded'
                      : result.status === 'rejected_output'
                        ? 'validation_failed'
                        : 'unavailable');
      return {
        status: 'failure',
        kind,
        ...(result.status === 'saved_unavailable'
          ? { visitQuestionRecovery: result.recovery }
          : {}),
      };
    }
    // A new card built without an unreadable local source names it in the same
    // app-owned paragraph as a conversation answer, directly above the card.
    // Photo and meal omission lines join it; they are never sent to a model.
    const unreadAnswer = withUnreadSourceNotice(
      {
        status: 'answer',
        answer: t('visitQuestions.conversation.answer.ready'),
        citations: [],
      },
      result.generation.unreadCoverage ?? [],
    ).answer;
    const answer = [
      unreadAnswer,
      ...noticesBelowAnswer(result.generation.localNotices ?? [], unreadAnswer),
    ].join('\n\n');
    if (input.observer?.onRetentionCandidate) {
      const prepare = prepareConversationVisitRetention({
        result,
        question: input.question,
        answer,
        loadLocalData: deps.loadLocalData,
        registry: deps.registry,
        registerSource: deps.registerSource,
      });
      let writing = false;
      try {
        const candidate = await prepare(input.signal);
        writing = true;
        await input.observer.onRetentionCandidate(candidate, input.signal);
      } catch (error) {
        if (input.signal.aborted)
          return { status: 'failure', kind: 'cancelled' };
        if (error instanceof RetainedSourceInvalidError)
          return { status: 'failure', kind: 'stale_evidence' };
        input.observer.onRetentionFailure?.(writing ? undefined : prepare);
      }
    }
    // Restored citations use registry aliases; the new workflow's validator
    // knows only the references from its own evidence preparation. Preserve
    // both proofs rather than rejecting all new candidates with a saved row.
    const restored = new Set<string>();
    const generated = new Set<string>();
    for (const { origin, question } of result.review.items) {
      const target = origin === 'saved' ? restored : generated;
      for (const citation of question.citations)
        target.add(stableEvidenceReference(citation));
      for (const citation of question.generatedArtifactContext ?? [])
        target.add(stableEvidenceReference(citation));
    }
    const validateSource: typeof result.generation.validateSource = async (
      reference,
      signal,
    ) => {
      if (signal.aborted) return false;
      const key = stableEvidenceReference(reference);
      if (!restored.has(key))
        return result.generation.validateSource(reference, signal);
      if (
        !(await deps.registry.revalidateEvidence([reference], signal)) ||
        signal.aborted
      )
        return false;
      return (
        !generated.has(key) ||
        result.generation.validateSource(reference, signal)
      );
    };
    return {
      status: 'answer',
      answer,
      citations: [],
      visitQuestions: {
        appointment: result.appointment,
        review: result.review,
        validateSource,
        restorationNotice: result.restorationNotice,
        restorationWarning: result.restorationWarning,
      },
    };
  };
  return scopedConversationRetentionTurn(run);
}
