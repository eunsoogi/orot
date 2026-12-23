import { leaseRefreshNeeded } from './continuousLeaseRefresh';
import {
  matchesInterruptedConversation,
  type ContinuousConversationStore,
  type InterruptedConversation,
} from './conversationSelectionReady';
import type {
  ConversationSession,
  ConversationSessionOptions,
} from './conversationSessionTypes';

type Target = Awaited<
  ReturnType<NonNullable<ConversationSessionOptions['continuousSession']>>
>;

function planConversationSelectionRefresh(
  input: {
    store: ContinuousConversationStore;
    target: Target;
    current: () => boolean;
    signal: AbortSignal;
    restart: (id: number) => Promise<void>;
  },
  existing: ConversationSession,
  lease: { id: string; version: number } | undefined | null,
  interrupted: InterruptedConversation | undefined,
  initialId: number,
) {
  const { store, target, current, signal } = input;
  const renew = leaseRefreshNeeded(lease, target, existing);
  const restart = matchesInterruptedConversation(
    interrupted,
    existing,
    initialId,
    store.getSnapshot().activeId,
    target,
    lease,
  );
  return {
    changed: renew || restart,
    work: renew
      ? store.refreshLease(existing.id, target, current, signal)
      : restart
        ? input.restart(existing.id)
        : undefined,
  };
}

/** Refresh and show the attached conversation that the selected model resolved
 * to. Returns whether its page changed, or undefined for a retired selection. */
export async function showAttachedConversation(
  ...[input, existing, lease, interrupted, initialId, leaveShown]: [
    ...Parameters<typeof planConversationSelectionRefresh>,
    leaveShown: (id: number) => unknown,
  ]
): Promise<boolean | undefined> {
  const { store, current } = input;
  const plan = planConversationSelectionRefresh(
    input,
    existing,
    lease,
    interrupted,
    initialId,
  );
  if (plan.work) await plan.work;
  if (!current()) return undefined;
  if (existing.id !== initialId) store.cancel(initialId);
  leaveShown(existing.id);
  store.select(existing.id);
  return plan.changed;
}
