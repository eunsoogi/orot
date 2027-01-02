import type { LanguageModelResponse } from '@orot/model-runtime';
import type { EvidenceReference, MultiAgentExecutionIdentity } from './contracts';
import type { ModelAuthorizationGrant } from './modelAuthorization';
import type { ModelCallOutcome } from './modelCall';
import { canceled, stop, type RuntimeContext } from './runtimeContext';

export interface LiveResultAuthority {
  readonly signal: AbortSignal;
  isCurrent(): boolean;
  subscribe(listener: () => void): () => void;
}

export interface WorkflowResultPublication<T> {
  /** The app owns the atomic save under the actual terminal response's live grant.
   * This checks current consent, not the freshness of the already-read records. */
  readonly publishValidatedResult?: (
    result: { readonly value: T; readonly citations: readonly EvidenceReference[] },
    authority: LiveResultAuthority,
  ) => Promise<'published' | 'consent_required' | 'unavailable'>;
}

const origins = new WeakMap<
  LanguageModelResponse,
  {
    grant: ModelAuthorizationGrant;
    execution: MultiAgentExecutionIdentity;
    signal: AbortSignal;
  }
>();

export function rememberResponseGrant<T extends ModelCallOutcome>(
  outcome: T,
  grant: ModelAuthorizationGrant,
  execution: MultiAgentExecutionIdentity,
  signal: AbortSignal,
): T {
  if (outcome.status === 'response' && grant.supportsLiveChecks)
    origins.set(outcome.response, { grant, execution, signal });
  return outcome;
}

export function consumedResponseGrant<T>(
  context: RuntimeContext<T>,
  response: LanguageModelResponse,
): ModelAuthorizationGrant | undefined {
  const origin = origins.get(response);
  const { consent, execution } = context.options;
  return origin?.execution === execution &&
    origin.signal === context.signal &&
    (!execution.remoteProcessing ||
      (consent.isAuthorizationCurrent && consent.subscribeAuthorizationInvalidation))
    ? origin.grant
    : undefined;
}

export function bindResultPublication<T>(
  context: RuntimeContext<T>,
  response: LanguageModelResponse,
) {
  if (context.publication?.publishValidatedResult)
    context.terminalPublicationGrant = consumedResponseGrant(context, response);
}

/** Preserve the checked result's actual consent until the app's atomic commit.
 * Once published, later revocation does not undo a completed durable result. */
export async function publishResult<T>(context: RuntimeContext<T>) {
  const outcome = context.outcome;
  const publish = context.publication?.publishValidatedResult;
  if (!publish || outcome?.status !== 'result') return;
  const grant = context.terminalPublicationGrant;
  if (context.signal.aborted) {
    canceled(context);
    return;
  }
  let open = true;
  const subscriptions = new Set<() => void>();
  const current = () => open && !context.signal.aborted && grant?.isCurrent() === true;
  const revoked = () =>
    stop(context, 'The final result is no longer authorized for publication.', 'consent_required');
  if (!current()) {
    revoked();
    return;
  }
  const authority: LiveResultAuthority = {
    signal: context.signal,
    isCurrent: current,
    subscribe(listener) {
      if (!current() || !grant) {
        listener();
        return () => {};
      }
      const release = grant.subscribeInvalidation(listener);
      subscriptions.add(release);
      return () => {
        subscriptions.delete(release);
        release();
      };
    },
  };
  try {
    const status = await publish({ value: outcome.value, citations: outcome.citations }, authority);
    if (status === 'published') return;
    if (context.signal.aborted) canceled(context);
    else if (!current()) revoked();
    else stop(context, 'The validated result could not be published.', status);
  } finally {
    open = false;
    for (const release of subscriptions) release();
  }
}
