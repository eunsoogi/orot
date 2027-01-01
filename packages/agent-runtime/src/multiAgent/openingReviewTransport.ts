import type { LanguageModelProvider, LanguageModelRequest } from '@orot/model-runtime';
import type { ExecutionConsentPort, MultiAgentExecutionIdentity } from './contracts';
import { authorizeModelCall } from './modelAuthorization';
import { callModel, dispatchAuthorizedModelCall } from './modelCall';

/** Tell the adapter the closed set of replies without changing the request. */
function expecting(
  provider: LanguageModelProvider,
  expectedReplies: readonly string[],
): LanguageModelProvider {
  return {
    ...provider,
    generate: (request, options) => provider.generate(request, { ...options, expectedReplies }),
    ...(provider.stream
      ? {
          stream: (request, options) => provider.stream!(request, { ...options, expectedReplies }),
        }
      : {}),
  };
}

/** Already-proposed ordinary text still needs a separately authorized, live review.
 * Report previews stay on the standard model path with their established output policy. */
export async function dispatchContextualOpening(input: {
  provider: LanguageModelProvider;
  /** The replies of a review, when they are a closed set. */
  expectedReplies?: readonly string[];
  request: LanguageModelRequest;
  execution: MultiAgentExecutionIdentity;
  consent: ExecutionConsentPort;
  signal: AbortSignal;
  providerOwnedReport: boolean;
  prepared?: { isCurrent: () => Promise<boolean> };
}) {
  const { expectedReplies, request, execution, consent, signal, prepared } = input;
  const provider = expectedReplies ? expecting(input.provider, expectedReplies) : input.provider;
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
  return dispatchAuthorizedModelCall(provider, request, execution, grant, signal);
}
