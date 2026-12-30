import type { LanguageModelResponse } from '@orot/model-runtime';
import type { EvidenceReference, MultiAgentExecutionIdentity } from './contracts';
import type { ModelAuthorizationGrant } from './modelAuthorization';
import type { ModelCallOutcome } from './modelCall';
import { canceled, stop, type RuntimeContext } from './runtimeContext';

export interface WorkflowResultPublication<T> {
  /** The app saves the validated terminal result here, before the run's signal is disposed. */
  readonly publishValidatedResult?: (
    result: { readonly value: T; readonly citations: readonly EvidenceReference[] },
    signal: AbortSignal,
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

/** The answer has already arrived, so only a stop keeps it from being saved. */
export async function publishResult<T>(context: RuntimeContext<T>) {
  const outcome = context.outcome;
  const publish = context.publication?.publishValidatedResult;
  if (!publish || outcome?.status !== 'result') return;
  if (context.signal.aborted) {
    canceled(context);
    return;
  }
  const status = await publish(
    { value: outcome.value, citations: outcome.citations },
    context.signal,
  );
  if (status === 'published') return;
  if (context.signal.aborted) canceled(context);
  else stop(context, 'The validated result could not be published.', status);
}
