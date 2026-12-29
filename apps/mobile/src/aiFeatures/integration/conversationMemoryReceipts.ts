import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import type { GroundedRagAnswer } from '../../ragConversation/task';

type MemoryAttempt = 'not_attempted' | 'not_saved' | 'saved';
type Confirm = NonNullable<
  MultiAgentWorkflowOptions<GroundedRagAnswer>['confirmTerminalLocalAction']
>;

export type ConversationMemoryReceipt =
  | MemoryAttempt
  | 'already_saved'
  | 'authored-not-saved'
  /** The user asked to remember something and the model called no save. */
  | 'command-not-saved'
  | 'generated-report'
  /** A committed past health history save whose turn stopped before final reply. */
  | 'history-saved'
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

/** Separate approval outcomes cannot mask a proven storage commit. An already
 * approved report has dedicated copy; authored and prior-answer share local copy. */
export function settleConversationMemoryReceipt({
  authored = 'not_attempted',
  priorAnswer = 'not_attempted',
  reportCommitted,
  reportRefused = false,
  historyCommitted = false,
}: {
  authored?: MemoryAttempt;
  priorAnswer?: MemoryAttempt | 'already_saved';
  reportCommitted: boolean;
  reportRefused?: boolean;
  historyCommitted?: boolean;
}): ConversationMemoryReceipt {
  if (reportCommitted) return 'generated-report';
  if (authored === 'saved' || priorAnswer === 'saved') return 'saved';
  if (priorAnswer === 'already_saved') return 'already_saved';
  if (priorAnswer === 'not_saved') return 'not_saved';
  if (authored === 'not_saved') return 'authored-not-saved';
  if (historyCommitted) return 'history-saved';
  return reportRefused ? 'report-not-saved' : 'not_attempted';
}
