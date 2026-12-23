import type { ConversationExecutionAdapter } from '../conversationExecutionLease';

type Listener = Parameters<ConversationExecutionAdapter['subscribe']>[0];

/** A synthetic iOS that the person leaves, locks and opens again. It takes back
 * every lease that a request still holds when the device is locked. */
export function departingApp() {
  const listeners = new Set<Listener>();
  const leases = new Set<string>();
  let phase: 'active' | 'background' = 'active';
  let unlocked = true;
  let locks = 0;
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
    /** Like the app delegate: a new identity after every lock, and none while the app is away. */
    encounterProtectedDataGeneration: async () =>
      unlocked && phase === 'active'
        ? `00000000-0000-4000-8000-${String(locks).padStart(12, '0')}`
        : null,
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
      locks += 1;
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
