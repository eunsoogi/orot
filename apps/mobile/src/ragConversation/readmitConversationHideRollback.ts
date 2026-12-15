import type { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import type { ConversationRequestHideOperation } from '../storage/conversationRequestAdmission';
import type { ConversationRetentionSlot } from './conversationSessionTurns';

type Storage = ReturnType<typeof createConversationArtifactStorage>;
type Turn = ConversationRetentionSlot['turns'] extends Set<infer T> ? T : never;
type Initial = NonNullable<
  ReturnType<Turn['captureInitialPossibilityWriteForHide']>
>;

/** Review exactly the rolled back materialized turn; never hydrate archived rows. */
export async function readmitConversationHideRollback({
  slot,
  turn,
  original,
  storage,
  operation,
  signal,
  current,
}: {
  slot: ConversationRetentionSlot;
  turn: Turn;
  original: Initial;
  storage: Storage;
  operation: ConversationRequestHideOperation;
  signal: AbortSignal;
  current: () => boolean;
}) {
  const rollback = storage.takeHideRollback(operation);
  if (!rollback) return;
  const exactTurn = () =>
    slot.hidden &&
    slot.id === original.sessionId &&
    slot.version === original.version &&
    slot.turns.has(turn) &&
    original.requestId === rollback.requestId;
  const owns = () => !signal.aborted && current() && exactTurn();
  const pending = () => owns() && original.isExactPending();
  const completed = () => owns() && !original.isExactPending();
  let activated = false;
  const adopt = (eligible: () => boolean, resume: boolean) => {
    if (activated || !eligible()) return false;
    activated = true;
    slot.hidden = false;
    if (resume) turn.resume();
    return true;
  };
  const withdraw = () => {
    if (
      !activated ||
      slot.id !== original.sessionId ||
      slot.version !== original.version ||
      !slot.turns.has(turn)
    )
      return;
    activated = false;
    slot.hidden = true;
    turn.suspend();
  };
  try {
    if (
      completed() &&
      (await rollback.reviewCompleted(signal, completed)) &&
      completed()
    ) {
      return {
        status: 'already-committed' as const,
        stamp: {
          artifactId: original.requestId,
          createdAt: original.createdAt,
        },
        adopt: () => adopt(completed, false),
        withdraw,
      };
    }
    if (pending() && (await rollback.review(signal, pending)) && pending()) {
      return {
        status: 'retry-offered' as const,
        rollback,
        turn,
        adopt: () => adopt(pending, true),
        withdraw,
      };
    }
  } catch {
    // A failed protected reproof is not a grant.
  }
  if (exactTurn() && original.isExactPending()) turn.discardRetry();
  await rollback.abandon().catch(() => false);
}

export function prepareInitialPossibilityHide(
  slot: ConversationRetentionSlot,
  signal: AbortSignal,
  current: () => boolean,
) {
  if (slot.hidden || signal.aborted || !current()) return;
  const candidates = [...slot.turns].flatMap(turn => {
    const original = turn.captureInitialPossibilityWriteForHide();
    return original ? [{ turn, original }] : [];
  });
  if (candidates.length !== 1) return;
  const { turn, original } = candidates[0]!;
  if (original.sessionId !== slot.id || original.version !== slot.version)
    return;
  const binding = original.storage.bindHideRequest(
    original.admission,
    signal,
    current,
  );
  if (binding) return { turn, original, storage: original.storage, ...binding };
}
