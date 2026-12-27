import { AppState } from 'react-native';
import { appReturned, protectedDataReadable } from './conversationAppReturn';
import type { ConversationExecutionAdapter } from './conversationExecutionLease';

/** Inactive and background both count: only a clear phase of iOS says "left". */
export const appLeft = () =>
  AppState.currentState === 'inactive' ||
  AppState.currentState === 'background';

/** A photo reply that arrived is never given up because the app was left, the
 * device was locked or the background time ended. It waits in memory, and is
 * written when the device is readable and either the app is in front or its
 * background time still runs. Without the bridge nothing reports a lock, and
 * storage itself enforces access. */
export function photoReplySave(input: {
  readonly execution?: ConversationExecutionAdapter | null;
  readonly lease?: {
    readonly current: () => boolean;
    readonly recheck: () => Promise<boolean>;
  };
  /** Ends the wait. A write that is already committed stays committed. */
  readonly signal: AbortSignal;
}) {
  const { execution, lease, signal } = input;
  const readable = async (adapter: ConversationExecutionAdapter) =>
    adapter.bridgeAvailable !== true || protectedDataReadable(adapter);
  let locked = false;
  const unsubscribe = execution?.subscribe(event => {
    if (event.kind === 'protectedData' && !event.available) locked = true;
  });
  const allowed = () =>
    !locked && (!execution || !appLeft() || lease?.current() === true);
  /** Resolves to true when a write may start, and to false when `signal` ends it. */
  const ready = async (): Promise<boolean> => {
    while (!signal.aborted) {
      locked = false;
      if (!execution) return true;
      const now =
        (lease?.current() === true && (await lease.recheck())) ||
        (!appLeft() && (await readable(execution)));
      if (now && allowed()) return !signal.aborted;
      if (!(await appReturned(execution, signal, readable))) return false;
    }
    return false;
  };
  return {
    allowed,
    ready,
    /** `write` checks the fence until its commit, so an attempt that a lock or a
     * departure ends has stored nothing and starts again after the return. */
    async write(
      write: (fence: () => boolean) => Promise<boolean>,
    ): Promise<boolean> {
      while (await ready()) {
        if (await write(allowed).catch(() => false)) return true;
        if (signal.aborted || allowed()) return false;
      }
      return false;
    },
    close: () => unsubscribe?.(),
  };
}
