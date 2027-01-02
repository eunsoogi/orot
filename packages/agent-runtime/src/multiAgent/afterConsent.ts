import type { ModelAuthorizationResult } from './modelAuthorization';
import type { RuntimeContext } from './runtimeContext';

/** What a request read can be deleted until the person consents to sending it.
 * The app decides, and then this run sends nothing more. */
export function afterConsent<TResult>(context: RuntimeContext<TResult>) {
  const { options, signal } = context;
  return {
    /** Nothing is prepared or asked for once the run ended because of a deletion. */
    async before<T>(prepare: () => T) {
      if (context.withheld) throw context.withheld.error;
      return prepare();
    },
    /** A pause also ends the question, and the request would be asked for again. */
    async confirm<T extends { readonly grant: ModelAuthorizationResult }>(
      asked: AbortSignal,
      approval: T,
    ) {
      const { grant } = approval;
      const authorized = grant.status === 'authorized';
      // A denied decision can still leave a prepared input containing a deleted record.
      const settled = authorized || grant.status === 'consent_required';
      if (options.execution.remoteProcessing && (settled || (asked.aborted && !signal.aborted)))
        try {
          await options.confirmAfterConsent?.(
            context.currentEvidence,
            signal,
            authorized ? grant.approvedRequest() : undefined,
          );
        } catch (error) {
          context.withheld = { error };
          throw error;
        }
      return approval;
    },
  };
}
