import type { ConversationDispatchPreflight } from './conversationSendPreflight';
import type { ConversationSession } from './conversationSessionTypes';
import { messageNotSent } from './unsentComposer';

/** At most one Send per conversation is being checked. Stop, a change of the
 * current conversation, or disposal ends it. */
export function createConversationSendPreparations(
  update: (id: number, change: Partial<ConversationSession>) => void,
) {
  const active = new Map<number, AbortController>();
  const idle = { preparingSend: false, preparingQuickChoice: undefined };
  const cancel = (id: number) => {
    const controller = active.get(id);
    if (!controller) return;
    active.delete(id);
    controller.abort();
    if (!active.has(id)) update(id, idle);
  };
  return {
    has: (id: number) => active.has(id),
    owns: (id: number, controller: AbortController) =>
      active.get(id) === controller,
    begin(id: number) {
      const controller = new AbortController();
      active.set(id, controller);
      return controller;
    },
    clear(id: number, controller: AbortController) {
      if (active.get(id) !== controller) return;
      active.delete(id);
      update(id, idle);
    },
    cancel,
    dispose() {
      for (const id of active.keys()) cancel(id);
    },
  };
}

/** Photos have their own transport. When the last check of the model or the
 * history failed, their Send repeats the check that a typed message makes. */
export function photoSendConfirmation(input: {
  preparations: ReturnType<typeof createConversationSendPreparations>;
  beforeSend?: ConversationDispatchPreflight;
  disposed: () => boolean;
  find: (id: number) => ConversationSession | undefined;
  update: (id: number, change: Partial<ConversationSession>) => void;
}) {
  const { preparations, update } = input;
  const refuseSend = (id: number, reason?: string) => {
    if (!input.disposed() && input.find(id)) update(id, messageNotSent(reason));
  };
  return {
    refuseSend,
    async confirmPhotoSend(id: number): Promise<boolean> {
      const session = input.find(id);
      if (
        input.disposed() ||
        !session ||
        session.busy ||
        session.quarantined ||
        preparations.has(id)
      )
        return false;
      const controller = preparations.begin(id);
      const { signal } = controller;
      update(id, { preparingSend: true, error: '' });
      const stopped = new Promise<false>(resolve => {
        signal.addEventListener('abort', () => resolve(false), { once: true });
      });
      const ready = await Promise.race([
        input.beforeSend?.(id, signal).catch(() => false) ?? false,
        stopped,
      ]);
      // Stop needs no notice, and a change of conversation took it along.
      if (!ready && !signal.aborted && input.find(id)?.preparingSend)
        refuseSend(id);
      preparations.clear(id, controller);
      return Boolean(ready) && !signal.aborted;
    },
  };
}
