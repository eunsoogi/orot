import type { EvidenceCaveat } from '../../nextVisitQuestions/types';
import { nextVisitQuestionsCopy as copy } from '../../nextVisitQuestions/copy';
import type { runVisitQuestionWorkflow } from '../../agent/visitQuestions/workflow';
import type { VisitConversationEvidence } from './visitConversationEvidenceRun';
import type { VisitQuestionRouteGeneration } from './visitQuestionsRouteOperations';

type Ready = Extract<VisitQuestionRouteGeneration, { status: 'ready' }>;

/** Map a finished workflow to the route outcome. Omission lines stay
 * app-written and local. */
export function visitRouteGenerationResult(
  result: Awaited<ReturnType<typeof runVisitQuestionWorkflow>>,
  caveats: readonly EvidenceCaveat[],
  retainedSource: Ready['retainedSource'],
  conversation: VisitConversationEvidence,
): VisitQuestionRouteGeneration {
  const notices = conversation.notices();
  if (result.status === 'ready') {
    return {
      status: 'ready',
      questions: result.questions,
      caveats,
      retainedSource,
      unreadCoverage: result.unreadCoverage,
      ...(notices.length ? { localNotices: notices } : {}),
    };
  }
  if (result.status === 'provider_selection_required') {
    return {
      status: 'provider_unavailable',
      message: copy.generation.providerUnavailable,
      caveats,
    };
  }
  if (result.status === 'provider_unavailable') {
    return { status: 'provider_unavailable', message: result.message, caveats };
  }
  // Only the Overview recovery can prove an empty read. Preserve that result.
  if (result.status === 'no_evidence') return result;
  if (result.status === 'needs_clarification') {
    return {
      status: 'needs_clarification',
      message: result.message,
      // No useful discussion topic does not imply missing records; retain actual coverage warnings.
      caveats,
    };
  }
  if (result.status === 'consent_required') {
    return { status: 'consent_required', message: result.message, caveats };
  }
  if (result.status === 'cancelled') return { status: 'cancelled' };
  return {
    status: result.status,
    message: result.message,
    caveats,
    ...('recordsUnread' in result ? { recordsUnread: true as const } : {}),
    ...('readRecordDeleted' in result && result.readRecordDeleted
      ? { readRecordDeleted: true as const }
      : {}),
    ...('providerErrorCode' in result && result.providerErrorCode
      ? { providerErrorCode: result.providerErrorCode }
      : {}),
  };
}
