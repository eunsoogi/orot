import type {
  EvidenceReference,
  MultiAgentRunResult,
} from '@orot/agent-runtime';
import type { RagConversationFailureKind } from '../../ragConversation/outcome';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { healthPatternFailureKind } from './healthPatternFailureKind';
import type { HealthPatternToolSource } from './healthPatternSharedTools';
import { AiProviderSelectionError } from './provider';
import type {
  HealthPatternQuestionOwner,
  PatternResult,
  SelectedHealthPatternOutcome,
} from './selectedHealthPatternTypes';

type Series = Extract<
  Awaited<ReturnType<HealthPatternQuestionOwner['readSelectedSeries']>>,
  { status: 'ready' }
>;
type Ended = Exclude<SelectedHealthPatternOutcome, PatternResult>;

const failed = (kind: RagConversationFailureKind) =>
  ({ status: 'failed', kind }) as const;
const cancelled = { status: 'cancelled' } as const;

/** Remembers which check ended one run. The runtime reports a refused dispatch
 * alike for a replaced model, a changed record and an unread one, so its
 * status alone cannot name the cause. */
export function createHealthPatternRunCause(actionCurrent: () => boolean) {
  let selectionReplaced = false;
  let changed = false;
  let unread = false;
  let runRegistry: LocalEvidenceReferenceRegistry | undefined;
  const reading = async <T>(read: () => Promise<T>) => {
    try {
      return await read();
    } catch (error) {
      unread = true;
      throw error;
    }
  };
  const stopped = (): Ended => {
    if (selectionReplaced || !actionCurrent()) return cancelled;
    if (unread) return failed('retrieval_failed');
    return changed ? failed('stale_evidence') : cancelled;
  };
  return {
    reading,
    stopped,
    selectionCurrent(same: boolean) {
      if (!same) selectionReplaced = true;
      return !selectionReplaced && actionCurrent();
    },
    /** A refused check answers false for a changed record and for a record
     * that could not be read again. Only the first is a change. */
    recordsCurrent: (
      { registry, reproveScope, reproveSourceOwner }: Series,
      references: readonly EvidenceReference[],
      signal: AbortSignal,
    ) =>
      reading(async () => {
        const before = registry.failedReads;
        if (
          (await reproveScope(signal)) &&
          (await registry.revalidateEvidence(references, signal))
        )
          return true;
        if (signal.aborted) return false;
        if (
          registry.failedReads > before ||
          !(await reproveSourceOwner(signal))
        )
          unread = true;
        else changed = true;
        return false;
      }),
    tools:
      (tools: HealthPatternToolSource): HealthPatternToolSource =>
      source => {
        runRegistry = source.registry;
        return reading(() => tools(source));
      },
    /** Undefined when the run produced a result. */
    ended(response: MultiAgentRunResult<unknown>): Ended | undefined {
      if (!actionCurrent() || response.status === 'cancelled') return cancelled;
      if (response.status === 'consent_required') return { status: 'denied' };
      if (response.status === 'result') return undefined;
      if (response.status === 'stale_evidence' && runRegistry?.failedReads)
        unread = true;
      return selectionReplaced || changed || unread
        ? stopped()
        : failed(healthPatternFailureKind(response));
    },
    thrown(error: unknown): Ended {
      if (!actionCurrent()) return cancelled;
      if (error instanceof AiProviderSelectionError)
        return {
          status: 'model-unavailable',
          providerErrorCode: error.providerErrorCode,
        };
      return failed(unread ? 'retrieval_failed' : 'validation_failed');
    },
  };
}
