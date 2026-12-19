import type { ProviderError } from '@orot/model-runtime';
import { modelCatalogResponseSignals } from '../modelCatalogResponseSignals';
import type {
  ApiConnectionErrorKind,
  ApiHttpRequest,
  ApiHttpResponse,
  ApiHttpTransport,
} from './apiKeyProviderTypes';

/** Production transport over React Native `fetch`. Redirects are refused because a
 * redirect could forward the credential header to a host the user never chose. Any
 * thrown error is replaced so platform messages cannot echo request details. */
async function fetchApiHttp(
  request: ApiHttpRequest,
  signal?: AbortSignal,
  inspectCatalog = false,
): Promise<ApiHttpResponse> {
  let response: Response;
  try {
    const init: RequestInit & { redirect: 'error' } = {
      method: request.method,
      headers: request.headers,
      ...(request.body === undefined ? {} : { body: request.body }),
      redirect: 'error',
      ...(signal ? { signal } : {}),
    };
    response = await fetch(request.url, init);
  } catch {
    throw new ApiConnectionError(signal?.aborted ? 'cancelled' : 'network');
  }
  // React Native's XHR-based fetch may ignore `redirect: 'error'`; a response that
  // arrived through a redirect is discarded so redirected content is never trusted.
  if (wasRedirected(request.url, response))
    throw new ApiConnectionError('network');
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    json = undefined;
  }
  return {
    status: response.status,
    json,
    ...(inspectCatalog && {
      catalogPageSignals: modelCatalogResponseSignals(response.headers),
    }),
  };
}

export const fetchApiHttpTransport: ApiHttpTransport = (request, signal) =>
  fetchApiHttp(request, signal);

export const fetchApiModelCatalogTransport: ApiHttpTransport = (
  request,
  signal,
) => fetchApiHttp(request, signal, true);

const originOf = (url: string) =>
  /^https?:\/\/[^/?#]+/i.exec(url)?.[0].toLowerCase();

/** True when the platform reports a redirect or a final URL on another origin. The
 * origin is compared as text because React Native's `URL` lacks `origin`. */
export function wasRedirected(
  requestUrl: string,
  response: Partial<Pick<Response, 'url' | 'redirected'>>,
): boolean {
  if (response.redirected === true) return true;
  return (
    Boolean(response.url) && originOf(response.url!) !== originOf(requestUrl)
  );
}

/** Carries only a closed category; never a vendor message, URL, header or key. */
export class ApiConnectionError extends Error {
  constructor(readonly kind: ApiConnectionErrorKind | 'cancelled') {
    super(`API connection failed: ${kind}`);
    this.name = 'ApiConnectionError';
  }
}

export function connectionErrorKind(
  error: unknown,
): ApiConnectionErrorKind | 'cancelled' {
  return error instanceof ApiConnectionError ? error.kind : 'network';
}

const providerErrors: Readonly<
  Record<ApiConnectionErrorKind | 'cancelled', Omit<ProviderError, 'message'>>
> = {
  'invalid-key': { code: 'authentication_required', retryable: false },
  permission: { code: 'credential_unavailable', retryable: false },
  'workspace-required': { code: 'invalid_request', retryable: false },
  quota: { code: 'rate_limited', retryable: false },
  'rate-limited': { code: 'rate_limited', retryable: true },
  network: { code: 'provider_unavailable', retryable: true },
  unavailable: { code: 'provider_unavailable', retryable: true },
  'invalid-request': { code: 'invalid_request', retryable: false },
  malformed: { code: 'malformed_response', retryable: false },
  cancelled: { code: 'provider_unavailable', retryable: false },
};

/** Maps a shared connection state to the runtime error contract with a fixed message. */
export function providerErrorFor(
  kind: ApiConnectionErrorKind | 'cancelled',
  displayName: string,
): ProviderError {
  return {
    ...providerErrors[kind],
    message: `${displayName} request failed (${kind}).`,
  };
}
