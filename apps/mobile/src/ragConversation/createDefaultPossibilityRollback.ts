import type { ConversationHistoryRemoveOwner } from './conversationHistoryRemoveOwner';
import type {
  ConversationSession,
  ConversationSessionOptions,
} from './conversationSessionTypes';
import type { createConversationSessionRequests } from './conversationSessionRequests';
import type { ConversationPossibilityRollbackPort } from './conversationPossibilityRollbackPort';
import { createOwnedPossibilityRollbackHandoff } from './createOwnedPossibilityRollbackHandoff';

type Requests = ReturnType<typeof createConversationSessionRequests>;

export function createDefaultPossibilityRollback(
  options: ConversationSessionOptions,
  requests: Requests,
  activeId: () => number | false,
): ConversationPossibilityRollbackPort | undefined {
  if (options.possibilityRollback) return options.possibilityRollback;
  const retention = options.retention;
  if (
    !retention?.prepareInitialPossibilityHide ||
    !retention.readmitExactPossibilityRollback
  )
    return;
  const handoff = createOwnedPossibilityRollbackHandoff();
  return {
    retireSession: handoff.retireSession,
    has: handoff.has,
    takeOverviewRetry: handoff.takeRollback,
    retireOverviewRetry: handoff.retireExact,
    prepareHistoryHide(id, owner) {
      const owns = () =>
        owner.id === id &&
        !owner.signal.aborted &&
        owner.isCurrent() &&
        activeId() === id;
      if (!owns()) return;
      const exact = retention.prepareInitialPossibilityHide?.(
        id,
        owner.signal,
        owns,
      );
      if (!exact) return;
      const { storage, original, turn, operation } = exact;
      let split = false;
      let offered = false;
      let withdraw: (() => void) | undefined;
      const lease = { id: original.sessionId, version: original.version };
      const cleanup = async () => {
        if (!split) return;
        withdraw?.();
        if (offered) await handoff.retireExact(id, lease);
        else {
          turn.discardRetry();
          await storage
            .abandonInitialHide(original.admission)
            .catch(() => false);
        }
      };
      return {
        stopLive() {
          split = requests.abandon(id, turn);
          return split;
        },
        hide: () => retention.hide(id, exact),
        async takeRollback(lifetimeCurrent) {
          await original.settled;
          const ready = await retention.readmitExactPossibilityRollback?.(id, {
            ...exact,
            signal: owner.signal,
            current: () => lifetimeCurrent() && owns(),
          });
          if (!ready) return;
          withdraw = ready.withdraw;
          if (!lifetimeCurrent() || !owns()) {
            await cleanup();
            return;
          }
          if (ready.status === 'already-committed') {
            if (ready.adopt()) return ready;
            await cleanup();
            return;
          }
          offered = await handoff.offer(id, lease, ready);
          if (offered && lifetimeCurrent() && owns() && ready.adopt())
            return { status: 'retry-offered' };
          await cleanup();
          return;
        },
        retire: cleanup,
      };
    },
  };
}
export const publishPossibilityRollbackStamp =
  (
    activeId: () => number | false,
    find: (id: number) => ConversationSession,
    update: (id: number, change: Partial<ConversationSession>) => void,
  ) =>
  (id: number, stamp: { artifactId: string; createdAt: string }) => {
    if (activeId() === id && !find(id)?.quarantined)
      update(id, { possibilityRollbackStamp: stamp, unsavedCount: 0 });
  };

export function bindHistoryRemove(
  remove: (
    id: number,
    owner?: ConversationHistoryRemoveOwner,
  ) => Promise<void> | undefined,
  retireDrafts: (id: number) => void,
) {
  return (id: number, owner?: ConversationHistoryRemoveOwner) => {
    if (
      owner &&
      (owner.id !== id || owner.signal.aborted || !owner.isCurrent())
    )
      return;
    retireDrafts(id);
    return remove(id, owner);
  };
}
