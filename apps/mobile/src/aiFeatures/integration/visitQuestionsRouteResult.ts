import type { EvidenceCoverage } from '@orot/agent-runtime';
import { unreadSourceNotices } from '../../ragConversation/unreadSourceNotice';
import type { EvidenceCaveat } from '../../nextVisitQuestions/types';
import { nextVisitQuestionsCopy as copy } from '../../nextVisitQuestions/copy';
import type { runVisitQuestionWorkflow } from '../../agent/visitQuestions/workflow';
import type { VisitConversationEvidence } from './visitConversationEvidenceRun';
import type { VisitQuestionRouteGeneration } from './visitQuestionsRouteOperations';

type Ready = Extract<VisitQuestionRouteGeneration, { status: 'ready' }>;

/**
 * Map a finished workflow to the route outcome. A result whose Conversation
 * photo or meal permission retired during the run is not offered: the user
 * refreshes instead. Omission lines stay app-written and local.
 */
export function visitRouteGenerationResult(
  result: Awaited<ReturnType<typeof runVisitQuestionWorkflow>>,
  caveats: readonly EvidenceCaveat[],
  validateSource: Ready['validateSource'],
  conversation: VisitConversationEvidence,
  extraUnreadCoverage: readonly EvidenceCoverage[] = [],
): VisitQuestionRouteGeneration {
  if (!conversation.current())
    return {
      status: 'refresh_required',
      message: copy.generation.refreshRequired,
    };
  if (result.status === 'ready') {
    const unreadCoverage = [
      ...(result.unreadCoverage ?? []),
      ...extraUnreadCoverage,
    ];
    const notices = [
      ...new Set([
        ...conversation.notices(),
        ...unreadSourceNotices(unreadCoverage),
      ]),
    ];
    return {
      status: 'ready',
      questions: result.questions,
      caveats,
      validateSource,
      ...(unreadCoverage.length ? { unreadCoverage } : {}),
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
    ...('providerErrorCode' in result && result.providerErrorCode
      ? { providerErrorCode: result.providerErrorCode }
      : {}),
  };
}

/** Optional public lookup must never abort local visit-question generation when it throws. */
export async function runOptionalPublicSearch(
  run: () => Promise<{
    readonly result: { readonly status: string };
    readonly caveat?: EvidenceCaveat;
    readonly spentModelCall?: boolean;
  }>,
  signal: AbortSignal,
  isCurrentOwner?: () => boolean,
): Promise<
  | { readonly cancelled: true }
  | {
      readonly cancelled: false;
      readonly caveat?: EvidenceCaveat;
      readonly spentModelCall: boolean;
    }
> {
  try {
    const publicSearch = await run();
    if (
      publicSearch.result.status === 'cancelled' ||
      signal.aborted ||
      isCurrentOwner?.() === false
    )
      return { cancelled: true };
    return {
      cancelled: false,
      caveat: publicSearch.caveat,
      spentModelCall: Boolean(publicSearch.spentModelCall),
    };
  } catch {
    if (signal.aborted || isCurrentOwner?.() === false)
      return { cancelled: true };
    return {
      cancelled: false,
      caveat: 'public_search_failed',
      spentModelCall: false,
    };
  }
}

/** Earlier AI results are optional context; failures disclose them as unread. */
export async function loadOptionalGeneratedArtifacts<T>(
  load: (() => Promise<T>) | undefined,
  signal: AbortSignal,
  isCurrentOwner?: () => boolean,
): Promise<
  | { readonly cancelled: true }
  | {
      readonly cancelled: false;
      readonly generated: T | undefined;
      readonly unread: readonly EvidenceCoverage[];
    }
> {
  try {
    return { cancelled: false, generated: await load?.(), unread: [] };
  } catch {
    if (signal.aborted || isCurrentOwner?.() === false)
      return { cancelled: true };
    return {
      cancelled: false,
      generated: undefined,
      unread: [
        {
          sourceKind: 'generated_artifact',
          searchedSourceIds: [],
          returnedCount: 0,
          gaps: ['generated_artifact_preparation_unavailable'],
          truncated: false,
          resultLimit: 5,
          unavailable: true,
        },
      ],
    };
  }
}

export function composeVisitRevalidation<
  T extends readonly unknown[],
  Args extends readonly unknown[] = [],
>(
  generated:
    | {
        readonly owns: (ref: T[number]) => boolean;
        readonly validate: (
          refs: readonly T[number][],
          signal: AbortSignal,
        ) => Promise<boolean>;
      }
    | undefined,
  revalidateLocal: (refs: T, ...rest: Args) => Promise<boolean>,
) {
  return async (references: T, ...rest: Args) => {
    const artifactReferences = references.filter(ref => generated?.owns(ref));
    const localReferences = references.filter(ref => !generated?.owns(ref));
    return (
      (!artifactReferences.length ||
        Boolean(
          generated &&
          (await generated.validate(
            artifactReferences,
            new AbortController().signal,
          )),
        )) &&
      (!localReferences.length ||
        (await revalidateLocal(localReferences as unknown as T, ...rest)))
    );
  };
}
