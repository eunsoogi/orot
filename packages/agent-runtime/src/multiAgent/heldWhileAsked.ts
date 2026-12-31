import type { RuntimeContext } from './runtimeContext';

/** What a request read can be deleted while the person is asked about sending
 * it. The app compares the time before the question with the time after it. */
export function heldWhileAsked<TResult>(context: RuntimeContext<TResult>) {
  const { options, signal } = context;
  let confirm: (() => Promise<void>) | undefined;
  return {
    async before<T>(ask: () => T) {
      if (context.withheld) throw context.withheld.error;
      confirm = await options.holdWhileAsked?.(context.currentEvidence, signal);
      return ask();
    },
    /** A pause also ends the question, and the request would be asked for again. */
    async after<T extends { readonly grant: { readonly status: string } }>(
      asked: AbortSignal,
      approval: T,
    ) {
      if (approval.grant.status === 'authorized' || (asked.aborted && !signal.aborted))
        try {
          await confirm?.();
        } catch (error) {
          context.withheld = { error };
          throw error;
        }
      return approval;
    },
  };
}
