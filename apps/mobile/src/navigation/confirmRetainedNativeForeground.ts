import { useEffect, type RefObject } from 'react';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';

type Native = NonNullable<ReturnType<typeof conversationExecutionNative>>;

/** AppState and native scene events reach JS independently. Wait for the
 * matching foreground signal before sampling the retained route's witness. */
export function confirmRetainedNativeForeground(
  native: Native | null | undefined,
  signal: AbortSignal | undefined,
  confirm: () => Promise<boolean>,
): Promise<boolean> {
  if (!native?.bridgeAvailable || !signal || signal.aborted)
    return Promise.resolve(false);
  if (native.currentPhase?.() === 'active') return confirm();
  return new Promise(resolve => {
    let stopNative: (() => void) | undefined;
    let stopApp: (() => void) | undefined;
    let settled = false;
    const finish = (ready: boolean) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', cancel);
      stopNative?.();
      stopApp?.();
      if (!ready || signal.aborted) resolve(false);
      else confirm().then(resolve, () => resolve(false));
    };
    const cancel = () => finish(false);
    const inspect = () => {
      if (signal.aborted || AppState.currentState !== 'active') cancel();
      else if (native.currentPhase?.() === 'active') finish(true);
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const state = AppState.addEventListener('change', value => {
        if (value !== 'active') cancel();
      });
      stopApp = () => state.remove();
      stopNative = native.subscribe(event => {
        if (event.kind === 'protectedData' && !event.available) cancel();
        else if (event.kind === 'phase' || event.kind === 'foreground')
          inspect();
      });
    } catch {
      cancel();
    }
    if (settled) {
      stopNative?.();
      stopApp?.();
    } else inspect();
  });
}

/** Use the caller's exact authorized protection witness, not the new bridge as authority. */
export function reproveWatchedReport(
  owner: AbortController | undefined,
  witness: { confirm: () => Promise<boolean> } | undefined,
  verifiedEmpty = false,
): Promise<boolean> {
  if (!owner) return Promise.resolve(verifiedEmpty);
  if (!witness) return Promise.resolve(false);
  return confirmRetainedNativeForeground(
    conversationExecutionNative(),
    owner.signal,
    () => witness.confirm(),
  );
}

/** A positive access event retries a retired read, not an admitted snapshot. */
export function useRetainedNativeUnlock(
  active: boolean,
  canAccess: () => boolean,
  invalidate: () => void,
  settled: RefObject<boolean>,
) {
  useEffect(() => {
    if (!active) return;
    try {
      return conversationExecutionNative()?.subscribe(event => {
        if (
          event.kind === 'protectedData' &&
          event.available &&
          !settled.current &&
          canAccess()
        )
          invalidate();
      });
    } catch {
      // A missing native event cannot reopen protected data.
    }
  }, [active, canAccess, invalidate, settled]);
}
