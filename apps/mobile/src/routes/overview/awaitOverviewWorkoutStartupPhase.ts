import type { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';

type Protection = NonNullable<ReturnType<typeof conversationExecutionNative>>;

/** The first AppState snapshot can be unknown while the ordinary local reader
 * has already settled. Wait for the first known phase before attempting the
 * workout, without probing protection or opening its source in the meantime.
 * The existing read deadline and owner abort bound this notification wait. */
export function awaitOverviewWorkoutStartupPhase(
  native: Protection,
  signal: AbortSignal,
  ownerCurrent: () => boolean,
): Promise<boolean> {
  return new Promise(resolve => {
    let settled = false;
    let unsubscribe: (() => void) | undefined;
    const finish = (accepted: boolean) => {
      if (settled) return;
      settled = true;
      unsubscribe?.();
      signal.removeEventListener('abort', abort);
      resolve(accepted);
    };
    const abort = () => finish(false);
    const inspect = () => {
      if (signal.aborted || !ownerCurrent()) return abort();
      const phase = native.currentPhase?.();
      if (phase !== 'unknown') finish(phase === 'active');
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      unsubscribe = native.subscribe(event => {
        if (event.kind === 'protectedData' && !event.available) abort();
        else if (event.kind === 'phase' || event.kind === 'foreground')
          inspect();
      });
      if (settled) unsubscribe();
      else inspect();
    } catch {
      abort();
    }
  });
}
