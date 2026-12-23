import type { ConversationExecutionAdapter } from '../conversationExecutionLease';

type Listener = Parameters<ConversationExecutionAdapter['subscribe']>[0];

/** A synthetic iOS that the person leaves, locks and opens again. It takes back
 * every lease that a request still holds when the device is locked. */
export function departingApp() {
  const listeners = new Set<Listener>();
  const leases = new Set<string>();
  let phase: 'active' | 'background' = 'active';
  let unlocked = true;
  let markLeft = () => {};
  const left = new Promise<void>(resolve => {
    markLeft = resolve;
  });
  const emit = (event: Parameters<Listener>[0]) => {
    for (const listener of [...listeners]) listener(event);
  };
  const execution: ConversationExecutionAdapter = {
    bridgeAvailable: true,
    currentPhase: () => phase,
    begin: async requestId => Boolean(leases.add(requestId)),
    end: requestId => {
      leases.delete(requestId);
    },
    isActive: async requestId => leases.has(requestId),
    protectedDataAvailable: async () => unlocked,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    execution,
    /** Resolves when the app is left for the first time. */
    left,
    heldLeases: () => leases.size,
    leave() {
      phase = 'background';
      emit({ kind: 'phase' });
      markLeft();
    },
    lock() {
      unlocked = false;
      emit({ kind: 'protectedData', available: false });
      for (const requestId of [...leases]) emit({ kind: 'expired', requestId });
    },
    comeBack() {
      unlocked = true;
      emit({ kind: 'protectedData', available: true });
      phase = 'active';
      emit({ kind: 'phase' });
      emit({ kind: 'foreground' });
    },
  };
}
