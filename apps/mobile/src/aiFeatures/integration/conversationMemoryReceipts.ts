import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import type { GroundedRagAnswer } from '../../ragConversation/task';

type MemoryAttempt = 'not_attempted' | 'not_saved' | 'saved';
type Confirm = NonNullable<
  MultiAgentWorkflowOptions<GroundedRagAnswer>['confirmTerminalLocalAction']
>;

export type ConversationMemoryReceipt =
  | MemoryAttempt
  | 'already_saved'
  | 'generated-report'
  /** The save of a stored report was refused before anything was written. */
  | 'report-not-saved';

export function admittedMutationAnswerIds(
  history: {
    readonly historicalDialogueParents?: readonly { readonly id: string }[];
    readonly references: readonly import('@orot/agent-runtime').EvidenceReference[];
  },
  registry: {
    resolve(
      reference: import('@orot/agent-runtime').EvidenceReference,
    ): { readonly sourceKind: string; readonly sourceId: string } | undefined;
  },
) {
  return new Set([
    ...(history.historicalDialogueParents ?? []).map(turn => turn.id),
    ...history.references.flatMap(reference => {
      const original = registry.resolve(reference);
      return original?.sourceKind === 'generated_artifact'
        ? [original.sourceId]
        : [];
    }),
  ]);
}

export function composeConversationTerminalConfirm(
  handlers: Record<string, Confirm | undefined>,
  fallback?: Confirm,
): Confirm | undefined {
  if (!fallback && Object.values(handlers).every(handler => !handler))
    return undefined;
  return async offer => (handlers[offer.toolId] ?? fallback)?.(offer);
}

/** Separate outcomes cannot mask a proven storage commit. */
export function settleConversationMemoryReceipt({
  priorAnswer = 'not_attempted',
  reportCommitted,
  reportRefused = false,
}: {
  priorAnswer?: MemoryAttempt | 'already_saved';
  reportCommitted: boolean;
  reportRefused?: boolean;
}): ConversationMemoryReceipt {
  if (reportCommitted) return 'generated-report';
  if (priorAnswer !== 'not_attempted') return priorAnswer;
  return reportRefused ? 'report-not-saved' : 'not_attempted';
}
