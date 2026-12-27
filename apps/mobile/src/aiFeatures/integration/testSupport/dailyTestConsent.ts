import type {
  ExecutionConsentPort,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';

/** Synthetic Settings port retains the exact accepted outbound request,
 * not a general or reusable grant. Fixtures with revocation use their own owner. */
export function dailyTestConsent(
  authorize: ExecutionConsentPort['authorize'] = async () => 'authorized',
) {
  const accepted = new WeakSet<OutboundProcessingRequest>();
  const decision = jest.fn(async (request: OutboundProcessingRequest) => {
    const value = await authorize(request);
    if (value === 'authorized' && !request.signal.aborted)
      accepted.add(request);
    return value;
  });
  return {
    authorize: decision,
    isAuthorizationCurrent: (request: OutboundProcessingRequest) =>
      // Like Settings, an on-device request needs no outbound decision.
      (!request.remoteProcessing || accepted.has(request)) &&
      !request.signal.aborted,
    subscribeAuthorizationInvalidation:
      (_request: OutboundProcessingRequest, _listener: () => void) => () => {},
  } satisfies ExecutionConsentPort;
}
