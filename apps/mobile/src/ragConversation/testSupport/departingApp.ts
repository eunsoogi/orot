import type { ConversationExecutionAdapter } from '../conversationExecutionLease';

type Listener = Parameters<ConversationExecutionAdapter['subscribe']>[0];

/** A synthetic iOS that the person leaves, locks and opens again. It takes back
 * every lease that a request still holds when the device is locked. `move` also
 * gives each change of the app state to the screens of a mounted app. */
export function departingApp(
  move: (phase: 'active' | 'inactive' | 'background') => void = () => {},
) {
  const listeners = new Set<Listener>();
  const leases = new Set<string>();
  let phase: 'active' | 'inactive' | 'background' = 'active';
  let unlocked = true;
  /** iOS cannot tell whether the protected data can be read, or fails to answer. */
  let unclear: 'unknown' | 'error' | undefined;
  let locks = 0;
  let markLeft = () => {};
  const left = new Promise<void>(resolve => {
    markLeft = resolve;
  });
  const away = () => phase !== 'active' || !unlocked;
  let markHeld = () => {};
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
    async protectedDataAvailable() {
      if (unclear === 'error') throw new Error('Synthetic protection failure.');
      return unclear ? null : unlocked;
    },
    subscribe(listener) {
      listeners.add(listener);
      if (away()) markHeld();
      return () => {
        listeners.delete(listener);
      };
    },
  };
  /** The native adapter reports an active app only as `foreground`. */
  const open = () => {
    phase = 'active';
    move(phase);
    emit({ kind: 'foreground' });
  };
  const unlock = () => {
    unlocked = true;
    emit({ kind: 'protectedData', available: true });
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
    /** Resolves once something begins to wait for the person while they are away,
     * so the departure was really observed. Ask before the person leaves. */
    held: () =>
      new Promise<void>(resolve => {
        markHeld = resolve;
      }),
    heldLeases: () => leases.size,
    /** Everything that still waits for an event of the app or of the lock. */
    waiting: () => listeners.size,
    leave(next: 'inactive' | 'background' = 'background') {
      phase = next;
      move(phase);
      emit({ kind: 'phase' });
      markLeft();
    },
    lock() {
      unlocked = false;
      locks += 1;
      emit({ kind: 'protectedData', available: false });
      for (const requestId of [...leases]) emit({ kind: 'expired', requestId });
    },
    /** The app is in front, whether or not the device has reported an unlock. */
    open,
    unlock,
    /** From now on iOS gives this answer about the protected data. */
    answerProtection(answer?: 'unknown' | 'error') {
      unclear = answer;
    },
    comeBack() {
      if (!unlocked) unlock();
      open();
    },
  };
}
