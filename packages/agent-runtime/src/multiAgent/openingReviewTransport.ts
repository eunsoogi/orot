import type { LanguageModelProvider, LanguageModelRequest } from '@orot/model-runtime';
import type { ExecutionConsentPort, MultiAgentExecutionIdentity } from './contracts';
import { authorizeModelCall } from './modelAuthorization';
import { callModel, dispatchAuthorizedModelCall } from './modelCall';

/** Observe the real adapter handoff, not merely entry into a potentially waiting provider. */
function observeOpeningReviewTransport(
  provider: LanguageModelProvider,
  observe?: () => void,
): LanguageModelProvider {
  if (!observe) return provider;
  let dispatched = false;
  const onTransportDispatch = () => {
    if (dispatched) return;
    dispatched = true;
    observe();
  };
  return {
    ...provider,
    generate: (request, options) => provider.generate(request, { ...options, onTransportDispatch }),
    ...(provider.stream
      ? {
          stream: (request, options) =>
            provider.stream!(request, { ...options, onTransportDispatch }),
        }
      : {}),
  };
}

/** Already-proposed ordinary text still needs a separately authorized, live review.
 * Report previews stay on the standard model path with their established output policy. */
export async function dispatchContextualOpening(input: {
  provider: LanguageModelProvider;
  request: LanguageModelRequest;
  execution: MultiAgentExecutionIdentity;
  consent: ExecutionConsentPort;
  signal: AbortSignal;
  providerOwnedReport: boolean;
  prepared?: { isCurrent: () => Promise<boolean>; onDispatch?: () => void };
}) {
  const { provider, request, execution, consent, signal, prepared } = input;
  if (!prepared)
    return callModel(
      provider,
      request,
      execution,
      consent,
      signal,
      undefined,
      undefined,
      undefined,
      undefined,
      input.providerOwnedReport,
    );
  const grant = await authorizeModelCall(request, execution, consent, signal, provider);
  if (grant.status !== 'authorized') return grant;
  if (!(await prepared.isCurrent())) return { status: 'cancelled' as const };
  return dispatchAuthorizedModelCall(
    observeOpeningReviewTransport(provider, prepared.onDispatch),
    request,
    execution,
    grant,
    signal,
  );
}
