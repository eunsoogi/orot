import { isAnthropicWorkspaceId } from './anthropicWorkspaceScope';
import type { ProviderError } from '@orot/model-runtime';
import { modelCatalogResponseSignals } from '../modelCatalogResponseSignals';
import type {
  ApiConnectionErrorKind,
  ApiHttpRequest,
  ApiHttpResponse,
  ApiHttpTransport,
  ApiKeyWireFormat,
} from './apiKeyProviderTypes';

/** The new spend-limit read must never turn into an organization-wide list.
 * Keep its exact filter and opaque pagination cursor on the allowed origin. */
function validSpendLimitRequest(url: string) {
  const prefix = 'https://api.anthropic.com/v1/organizations/spend_limits?';
  if (!url.startsWith(prefix)) return false;
  const query = new URLSearchParams(url.slice(prefix.length));
  const types = query.getAll('scope_type[]');
  const workspaces = query.getAll('workspace_id');
  const pages = query.getAll('page');
  return (
    types.length === 1 &&
    types[0] === 'workspace' &&
    workspaces.length === 1 &&
    isAnthropicWorkspaceId(workspaces[0]) &&
    (pages.length === 0 || (pages.length === 1 && !!pages[0])) &&
    [...query.keys()].every(key =>
      ['scope_type[]', 'workspace_id', 'page'].includes(key),
    ) &&
    !url.includes('#')
  );
}

/** Production transport over React Native `fetch`. Redirects are refused because a
 * redirect could forward the credential header to a host the user never chose. Any
 * thrown error is replaced so platform messages cannot echo request details. */
async function fetchApiHttp(
  request: ApiHttpRequest,
  signal?: AbortSignal,
  inspect?: 'catalog' | 'anthropicAccount' | 'anthropicOrganization',
): Promise<ApiHttpResponse> {
  const modelIdentity = inspect === 'anthropicAccount';
  const organizationIdentity = inspect === 'anthropicOrganization';
  const identityRead = modelIdentity || organizationIdentity;
  if (
    identityRead &&
    (request.method !== 'GET' ||
      request.body !== undefined ||
      !(modelIdentity
        ? /^https:\/\/api\.anthropic\.com\/v1\/models\?limit=100(?:&after_id=[^&#]+)?$/.test(
            request.url,
          )
        : /^https:\/\/api\.anthropic\.com\/v1\/organizations\/(?:workspaces|analytics\/(?:usage|cost))\?[^#]+$/.test(
            request.url,
          ) || validSpendLimitRequest(request.url)))
  )
    throw new ApiConnectionError('invalid-request');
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
  if (
    wasRedirected(request.url, response) ||
    (identityRead && response.url && response.url !== request.url)
  )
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
    ...((inspect === 'catalog' || inspect === 'anthropicAccount') && {
      catalogPageSignals: modelCatalogResponseSignals(response.headers),
    }),
    ...(identityRead &&
      response.status === 200 && {
        accountIdentity: {
          organizationId:
            response.headers.get('anthropic-organization-id') ?? undefined,
          workspaceId:
            response.headers.get('anthropic-workspace-id') ?? undefined,
        },
      }),
  };
}

export const fetchApiHttpTransport: ApiHttpTransport = (request, signal) =>
  fetchApiHttp(request, signal);

export const fetchApiModelCatalogTransport: ApiHttpTransport = (
  request,
  signal,
) => fetchApiHttp(request, signal, 'catalog');

/** Allow-list only documented scoped identity headers on the dedicated metadata read. */
export const fetchAnthropicAccountIdentityTransport: ApiHttpTransport = (
  request,
  signal,
) => fetchApiHttp(request, signal, 'anthropicAccount');

/** Read-only organization Admin metadata/reporting routes may return organization
 * identity without a workspace; only these allowlisted routes expose that header. */
export const fetchAnthropicOrganizationTransport: ApiHttpTransport = (
  request,
  signal,
) => fetchApiHttp(request, signal, 'anthropicOrganization');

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

/** Only a positively identified, documented inference size refusal uses this error.
 * It carries no provider text and never claims that a connection is invalid. */
export class ApiContextRefusalError extends Error {
  constructor() {
    super('The selected model refused the inference request size.');
    this.name = 'ApiContextRefusalError';
  }
}

export function contextRefusalError(): ProviderError {
  return {
    code: 'context_limit',
    retryable: false,
    message: 'The selected model refused the inference request size.',
  };
}

export function inferenceErrorFor(
  wire: Pick<ApiKeyWireFormat, 'classifyFailure' | 'isContextRefusal'>,
  status: number,
  json: unknown,
  displayName: string,
): ProviderError {
  return wire.isContextRefusal?.(status, json)
    ? contextRefusalError()
    : providerErrorFor(wire.classifyFailure(status, json), displayName);
}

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
