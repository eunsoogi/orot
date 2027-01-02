import { createConversationListeners } from '../../ragConversation/conversationListeners';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';

function createRecheck() {
  let open = false;
  const { subscribe, emit } = createConversationListeners();
  return {
    subscribe,
    /** A failed model selection is about to be checked again by At a Glance,
     * so the model is still being checked and the failure is no reason yet. */
    read: () => open,
    set(next: boolean) {
      if (open === next) return;
      open = next;
      emit();
    },
  };
}
const owners = new WeakMap<
  ConversationSessions,
  ReturnType<typeof createRecheck>
>();

export function overviewModelRecheck(store: ConversationSessions) {
  let owner = owners.get(store);
  if (!owner) owners.set(store, (owner = createRecheck()));
  return owner;
}
