import {
  readTerminalGenerationLimit,
  type ProviderError,
} from '@orot/model-runtime';

/** A closed cause produced only after the provider reports an explicit offline error. */
export class PublicSearchOfflineError extends Error {}

/** App-owned retrieval limitations only, never provider exception text. */
export const publicSearchFailureGaps = {
  offline:
    'Public web search was unavailable offline; no external evidence was retrieved.',
  unavailable:
    'Public web search was unavailable; no external evidence was retrieved.',
} as const;

/** The provider settled without usable results. The adapter still rejects; only a
 * workflow that treats this search as optional may continue without it. */
export function isSettledPublicSearchFailure(error: ProviderError): boolean {
  // Documented generation terminals, like the previous rejected malformed
  // response, settled without usable sources. A request-size refusal lacking
  // that terminal fact remains distinct.
  return (
    error.code === 'internal_error' ||
    error.code === 'malformed_response' ||
    readTerminalGenerationLimit(error) !== undefined
  );
}

/** These explicit failures invalidate only the isolated optional read. Do not
 * retry, reuse its payload, or recover refusal/configuration/programmer errors. */
export function permitsPublicSearchFallback(error: ProviderError): boolean {
  return [
    'provider_unavailable',
    'rate_limited',
    'authentication_required',
    'credential_unavailable',
    'unsupported_capability',
    'unsupported_input',
    'invalid_request',
  ].includes(error.code);
}
