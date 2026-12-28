import type { createConversationTurnRetention } from './conversationTurnRetention';
import type { PendingTurn } from './conversationSessionTypes';

/** A settled uncommitted turn needs interruption tracking, unless generation succeeded or a save/Stop owns it. */
export function hasUncommittedTurn(
  turn: ReturnType<typeof createConversationTurnRetention> | undefined,
  request: PendingTurn,
  signal: AbortSignal,
): boolean {
  return Boolean(
    turn &&
    !request.committed &&
    !request.answered &&
    !turn.hasPending() &&
    !signal.aborted,
  );
}

/** Fence failures must not overwrite an already-recorded save failure or answered turn. */
export function shouldReportFenceFailure(
  request: PendingTurn | undefined,
  errorKind: string | undefined,
): boolean {
  return !request?.answered && errorKind !== 'save';
}
