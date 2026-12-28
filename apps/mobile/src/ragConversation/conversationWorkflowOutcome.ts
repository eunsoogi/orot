import { possibilityCheckedEmpty } from './possibilityCheckedEmpty';
import {
  acceptResumedPossibilityReport,
  forwardPossibilityCreation,
  hasPossibilityCreationSeal,
  type PossibilityAttempt,
} from '../conversationTools/possibilityOriginalReceipt';
import { allowedOverviewCitationKinds } from '../conversationTools/overviewPossibilityOriginal';
import { isValidResumedPossibilityReport } from './clinicalClaimValidation';
import type { MultiAgentRunResult } from '@orot/agent-runtime';
import {
  isUnavailableReadCoverage,
  readStagedConsultedSources,
} from '@orot/agent-runtime';
import { markPossibilityConsultedOutcome } from '../conversationTools/possibilityConsultedSources';
import type { GroundedRagAnswer } from './task';
import type { RagConversationRunOptions } from './service';
import type { RagConversationOutcome } from './outcome';
import { reportWorkflowOutcome } from '../providers/diagnostics';
import { historicalArtifactOutcome } from './historicalArtifactAnswer';
import { trackValidatedEvidence } from './conversationRetentionEvidence';
import { isPublicWebReference } from '../externalMedicalEvidence/publicWebSources';
import { t } from '../i18n';
import {
  literatureCitationsMatch,
  literatureResultPresentation,
} from './literatureCitationBinding';
import { localClaimsMatch } from './localEvidenceClaims';
import { failureFromWorkflow } from './outcome';
import { publishPublicWebConversationLayout } from './conversationA2UIPublicWebLayout';
import { reportConversationA2UIFinalAdmission } from './conversationA2UIFinalDiagnostic';
import { withUnreadSourceNotice } from './unreadSourceNotice';

export type ConversationOutcomeOptions = Pick<
  RagConversationRunOptions,
  | 'explicitPossibilityChoice'
  | 'onInitialSearchStatus'
  | 'onValidatedEvidence'
  | 'readHistoricalArtifact'
  | 'resolveLocalEvidenceIdentity'
  | 'workflow'
> & {
  /** Set only by cold-resume recovery; live turns never re-admit unsealed output. */
  readonly resumed?: true;
};

/** Fresh and cold execution share identical final grounding, lineage and presentation gates.
 * This function never performs initial retrieval or submits another model request. */
export async function conversationWorkflowOutcome(
  result: MultiAgentRunResult<GroundedRagAnswer>,
  options: ConversationOutcomeOptions,
  signal?: AbortSignal,
  possibilityAttempt?: PossibilityAttempt,
): Promise<RagConversationOutcome> {
  options.onInitialSearchStatus?.(result.checkpoint.initialSearchStatus);
  reportWorkflowOutcome(
    'rag',
    result.status,
    'providerErrorCode' in result ? result.providerErrorCode : undefined,
    'reason' in result ? result.reason : undefined,
  );
  if (result.status === 'result') {
    const accepted = trackValidatedEvidence(
      result.checkpoint?.evidenceReferences,
      options.onValidatedEvidence,
      signal,
    );
    if (result.value.answerKind === 'conversation') {
      // Keep the separate empty-records outcome for explicit Analyze/shortcut;
      // clarifying replies stay ordinary conversation replies for every entry.
      if (
        options.explicitPossibilityChoice &&
        possibilityAttempt &&
        !result.checkpoint.evidenceReferences.length &&
        !result.citations.length &&
        possibilityCheckedEmpty(result.coverage)
      )
        return { status: 'no_evidence' };
      const insufficient =
        result.citations.length > 0 ||
        result.coverage.some(
          // A generated card that could not be read gave the reply nothing to
          // restate, so it does not demote an uncited conversational reply.
          coverage =>
            coverage.sourceKind === 'generated_artifact' &&
            !isUnavailableReadCoverage(coverage),
        );
      if (!insufficient && !signal?.aborted)
        reportConversationA2UIFinalAdmission(result.value);
      return accepted(
        withUnreadSourceNotice(
          insufficient
            ? { status: 'insufficient' }
            : {
                status: 'answer',
                answer: result.value.answer,
                ...(result.value.proactiveMemory === true
                  ? { proactiveMemory: true as const }
                  : {}),
                ...(result.value.replyPreferenceSpan
                  ? { replyPreferenceSpan: result.value.replyPreferenceSpan }
                  : {}),
                ...(result.value.authoredRoutineSpan
                  ? { authoredRoutineSpan: result.value.authoredRoutineSpan }
                  : {}),
                citations: [],
                ...(result.value.a2uiPresentation && !signal?.aborted
                  ? {
                      a2uiPresentation: result.value.a2uiPresentation,
                      ...(result.value.a2uiLocalDraft
                        ? { a2uiLocalDraft: result.value.a2uiLocalDraft }
                        : {}),
                    }
                  : {}),
              },
          result.coverage,
        ),
      );
    }
    if (!result.citations.length) return { status: 'insufficient' };
    // A literature explanation must be built from the same references that survived citation validation.
    if (
      !literatureCitationsMatch(
        result.value.literatureReferences ?? [],
        result.citations,
      )
    )
      return { status: 'insufficient' };
    if (
      result.value.localReferences?.length &&
      !localClaimsMatch(result.value.localReferences, result.citations)
    )
      return { status: 'insufficient' };
    if (result.value.answerKind === 'prior_output') {
      return accepted(
        await historicalArtifactOutcome(
          result,
          options,
          signal ?? new AbortController().signal,
        ),
      );
    }
    // A previous AI statement cannot by itself ground a new clinical assertion.
    if (
      result.citations.some(
        reference => reference.sourceKind === 'generated_artifact',
      )
    )
      return { status: 'insufficient' };
    const presentation = literatureResultPresentation(
      result.value.literatureReferences,
      result.citations,
      Boolean(result.value.localReferences?.length),
    );
    const publicWebNotice = result.citations.some(isPublicWebReference)
      ? t('externalMedicalEvidence.answer.publicWebDisclaimer')
      : undefined;
    const publicWebLayout =
      publicWebNotice &&
      !presentation.mixed &&
      !result.partialEvidence &&
      !signal?.aborted
        ? publishPublicWebConversationLayout(
            result.value,
            presentation.citations,
            publicWebNotice,
          )
        : undefined;
    const candidate = {
      status: 'answer' as const,
      ...(publicWebLayout ? { a2uiPresentation: publicWebLayout } : {}),
      // Label source-relative time even when the model omits that qualifier in its prose.
      answer: presentation.mixed
        ? `${result.value.answer}\n\n${t('ragConversation.mixed.recordComparisonUnavailable')}`
        : publicWebNotice
          ? `${result.value.answer}\n\n${publicWebNotice}`
          : result.citations.some(
                reference => reference.sourceKind === 'external_medical',
              )
            ? `${result.value.answer}\n\n${t('externalMedicalEvidence.answer.publicLiteratureDisclaimer')}`
            : result.coverage.some(
                  coverage =>
                    coverage.truncated &&
                    coverage.selectionMethod === 'ranked_retrieval',
                )
              ? `${result.value.answer}\n\n${t('ragConversation.literature.historicalRankedEvidence')}`
              : `${result.value.answer}\n\n${t('ragConversation.literature.historicalEvidence')}`,
      citations: presentation.citations,
      ...(result.value.possibilityPartial
        ? { possibilityPartial: true as const }
        : {}),
      ...(result.value.localClaimPassages
        ? { localClaimPassages: result.value.localClaimPassages }
        : {}),
      // A separately verified current authorship span is not an evidence or
      // answer excerpt. Forward it only after the grounded answer gates pass.
      ...(result.value.replyPreferenceSpan
        ? { replyPreferenceSpan: result.value.replyPreferenceSpan }
        : {}),
      ...(result.value.authoredRoutineSpan
        ? { authoredRoutineSpan: result.value.authoredRoutineSpan }
        : {}),
      ...(result.value.proactiveMemory === true
        ? { proactiveMemory: true as const }
        : {}),
    };
    const reportEligible =
      possibilityAttempt &&
      !signal?.aborted &&
      result.value.answerKind === 'grounded' &&
      !result.value.possibilityPartial &&
      result.citations.every(ref =>
        allowedOverviewCitationKinds.has(ref.sourceKind),
      );
    const forwarded = reportEligible
      ? forwardPossibilityCreation(
          candidate,
          result.value,
          possibilityAttempt,
          result.partialEvidence !== true,
        )
      : candidate;
    // Only a resumed run that lost its in-memory seal across checkpointing may
    // re-admit an unsealed report, and only after structural + clinical checks pass.
    const presented =
      options.resumed === true &&
      reportEligible &&
      !hasPossibilityCreationSeal(forwarded, possibilityAttempt.question) &&
      isValidResumedPossibilityReport(
        result.value.answer,
        possibilityAttempt.question,
        result.citations,
        result.coverage,
      )
        ? acceptResumedPossibilityReport(
            forwarded,
            possibilityAttempt,
            result.value.answer,
          )
        : forwarded;
    const consulted = readStagedConsultedSources(result.value);
    return accepted(
      withUnreadSourceNotice(
        consulted
          ? markPossibilityConsultedOutcome(presented, consulted)
          : presented,
        result.coverage,
      ),
    );
  }
  return failureFromWorkflow(result);
}
