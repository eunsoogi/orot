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

export function planConversationSelectionRefresh(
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
