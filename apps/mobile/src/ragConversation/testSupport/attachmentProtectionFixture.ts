import type { ConversationExecutionEvent } from '../conversationExecutionLease';

const listeners = new Set<(event: ConversationExecutionEvent) => void>();
let available = true;

export const protection = {
  observing: () => listeners.size > 0,
  change(value: boolean) {
    available = value;
    listeners.forEach(listener =>
      listener({ kind: 'protectedData', available }),
    );
  },
  reset() {
    listeners.clear();
    available = true;
  },
};
export const bridge = {
  conversationExecutionNative: () => ({
    bridgeAvailable: true,
    protectedDataAvailable: async () => available,
    subscribe(listener: (event: ConversationExecutionEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  }),
};
