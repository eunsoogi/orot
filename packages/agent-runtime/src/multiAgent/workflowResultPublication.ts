import type { LanguageModelResponse } from '@orot/model-runtime';
import type { EvidenceReference, MultiAgentExecutionIdentity } from './contracts';
import type { ModelAuthorizationGrant } from './modelAuthorization';
import type { ModelCallOutcome } from './modelCall';
import { canceled, stop, type RuntimeContext } from './runtimeContext';
import { observeUntilAbort } from './operationObservation';

export interface LiveResultAuthority {
  readonly signal: AbortSignal;
  isCurrent(): boolean;
  subscribe(listener: () => void): () => void;
}

export interface WorkflowResultPublication<T> {
  /** Optional existing UI prerequisite. The runtime performs its own source
   * reproof after this settles, before allowing any publication. */
  readonly prepareValidatedPublication?: (authority: LiveResultAuthority) => Promise<boolean>;
  /** App-owned commits may run only against the actual validated terminal
   * writer's unexpired authority. It is private and never replayable. */
  readonly publishValidatedResult?: (
    result: { readonly value: T; readonly citations: readonly EvidenceReference[] },
    authority: LiveResultAuthority,
  ) => Promise<'published' | 'consent_required' | 'stale_evidence' | 'unavailable'>;
}

const origins = new WeakMap<
  LanguageModelResponse,
  {
    grant: ModelAuthorizationGrant;
    execution: MultiAgentExecutionIdentity;
    signal: AbortSignal;
  }
>();

export function rememberPublicationGrant<T extends ModelCallOutcome>(
  outcome: T,
  grant: ModelAuthorizationGrant,
  execution: MultiAgentExecutionIdentity,
  signal: AbortSignal,
): T {
  if (outcome.status === 'response' && grant.supportsPublication)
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

/** Check the exact grant after the final source reproof and before the graph's
 * run signal is disposed. The app owns its atomic commit under this witness. */
export async function settleValidatedPublication<T>(
  context: RuntimeContext<T>,
  reprove: () => Promise<boolean>,
) {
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
  if (!current()) {
    stop(context, 'The final result is no longer authorized for publication.', 'consent_required');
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
    const prepare = context.publication?.prepareValidatedPublication;
    if (prepare) {
      const readiness = await observeUntilAbort(
        Promise.resolve().then(() => prepare(authority)),
        context.signal,
      );
      if (context.signal.aborted) {
        canceled(context);
        return;
      }
      if (!current()) {
        stop(
          context,
          'The final result is no longer authorized for publication.',
          'consent_required',
        );
        return;
      }
      if (readiness.kind !== 'value' || !readiness.value) {
        stop(context, 'Publication prerequisite changed.', 'stale_evidence');
        return;
      }
    }
    if (!(await reprove())) return;
    if (!current()) {
      if (context.signal.aborted) canceled(context);
      else
        stop(
          context,
          'The final result is no longer authorized for publication.',
          'consent_required',
        );
      return;
    }
    const status = await publish({ value: outcome.value, citations: outcome.citations }, authority);
    if (status !== 'published') {
      if (context.signal.aborted) canceled(context);
      else stop(context, 'The validated result could not be published.', status);
    } else if (!current()) {
      if (context.signal.aborted) canceled(context);
      else
        stop(
          context,
          'The final result is no longer authorized for publication.',
          'consent_required',
        );
    }
  } finally {
    open = false;
    for (const release of subscriptions) release();
  }
}
