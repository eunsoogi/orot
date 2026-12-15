import type { ConversationSession } from './conversationSessionTypes';
import type { createConversationTurnActivity } from './conversationTurnActivity';
import type { createConversationActivity } from './conversationActivity';
import type { createConversationRequestLifetime } from './conversationRequestLifetime';
import type { PendingTurn } from './conversationSessionTypes';

/** Dispose only request-owned resources; a removed session cannot be revived. */
export function createConversationRequestDisposal(input: {
  ordinaryMemory?: { discard: (id: number) => void; dispose: () => void };
  steering?: { clear: (id: number) => void; dispose: () => void };
  controllers: Map<number, AbortController>;
  pendingTurns: Map<number, PendingTurn>;
  activities: Map<number, ReturnType<typeof createConversationTurnActivity>>;
  snapshots: Map<number, ReturnType<typeof createConversationActivity>>;
  lifetime: ReturnType<typeof createConversationRequestLifetime>;
  saveRecovery: {
    suspend: (
      id: number,
      exclude?: Parameters<
        ReturnType<typeof createConversationRequestLifetime>['stopForOwnedHide']
      >[1],
    ) => void;
    dispose: () => void;
  };
  update: (id: number, change: Partial<ConversationSession>) => void;
}) {
  return {
    abandon(
      id: number,
      turn?: Parameters<typeof input.lifetime.stopForOwnedHide>[1],
    ) {
      input.ordinaryMemory?.discard(id);
      input.steering?.clear(id);
      const exact = Boolean(turn && input.lifetime.stopForOwnedHide(id, turn));
      input.saveRecovery.suspend(id, exact ? turn : undefined);
      if (!exact) input.lifetime.interrupt(id, 'cancelled', true);
      input.controllers.get(id)?.abort();
      input.activities.get(id)?.finish('cancelled');
      input.snapshots.get(id)?.settle();
      input.snapshots.delete(id);
      input.controllers.delete(id);
      input.pendingTurns.delete(id);
      input.update(id, {
        busy: false,
        pendingMessage: null,
        artifactContinuation: null,
        requestActivity: null,
      });
      return exact;
    },
    dispose() {
      input.ordinaryMemory?.dispose();
      input.steering?.dispose();
      input.saveRecovery.dispose();
      input.controllers.forEach((controller, id) => {
        input.lifetime.interrupt(id, 'interrupted');
        controller.abort();
      });
      input.activities.forEach(activity => activity.finish('cancelled'));
      input.snapshots.forEach(snapshot => snapshot.settle());
      input.snapshots.clear();
      input.controllers.clear();
      input.pendingTurns.clear();
    },
  };
}
