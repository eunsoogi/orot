import type {
  AnthropicWorkspaceScope,
  ApiHttpTransport,
  ApiKeyProviderDescriptor,
} from './apiKeyProviderTypes';
import {
  ApiConnectionError,
  connectionErrorKind,
  fetchAnthropicAccountIdentityTransport,
  fetchAnthropicOrganizationTransport,
} from './apiKeyHttp';
import { anthropicApiVersion } from './anthropicMessagesWire';
import {
  isAnthropicOrganizationId,
  isAnthropicWorkspaceId,
  scopedApiKeyDescriptor,
} from './anthropicWorkspaceScope';
import { loadApiKeyModelCatalog } from './apiKeyModelCatalog';
import { isRecord } from './wireJson';

type ScopeOptions = {
  transport?: ApiHttpTransport;
  signal?: AbortSignal;
  isCurrent(): boolean;
};
type Workspace = { id: string; name: string; userProfileId: unknown };

/** List authorized active workspaces only, not keys or member credentials. The
 * official immutable Default name identifies the default returned only with include_default.
 * Pagination must settle and exactly one Default must exist; no arbitrary alternative. */
async function readWorkspaces(key: string, options: ScopeOptions) {
  const transport = options.transport ?? fetchAnthropicOrganizationTransport;
  const entries = new Map<string, Workspace>();
  let organizationId: string | undefined;
  let cursor: string | undefined;
  const seen = new Set<string>();
  do {
    if (!options.isCurrent()) throw new ApiConnectionError('cancelled');
    const params = new URLSearchParams({
      include_default: 'true',
      include_archived: 'false',
    });
    if (cursor) params.set('after_id', cursor);
    const response = await transport(
      {
        method: 'GET',
        url:
          'https://api.anthropic.com/v1/organizations/workspaces?' +
          params.toString(),
        headers: {
          authorization: 'Bearer ' + key,
          'anthropic-version': anthropicApiVersion,
        },
      },
      options.signal,
    );
    if (!options.isCurrent()) throw new ApiConnectionError('cancelled');
    if (response.status === 401 || response.status === 403) return;
    if (
      response.status !== 200 ||
      !isAnthropicOrganizationId(response.accountIdentity?.organizationId) ||
      response.accountIdentity?.workspaceId !== undefined ||
      (organizationId &&
        organizationId !== response.accountIdentity.organizationId) ||
      !isRecord(response.json) ||
      !Array.isArray(response.json.data) ||
      typeof response.json.has_more !== 'boolean'
    )
      return;
    organizationId = response.accountIdentity.organizationId;
    for (const row of response.json.data) {
      if (
        !isRecord(row) ||
        row.type !== 'workspace' ||
        row.archived_at !== null ||
        !isAnthropicWorkspaceId(row.id) ||
        typeof row.name !== 'string' ||
        entries.has(row.id)
      )
        return;
      entries.set(row.id, {
        id: row.id,
        name: row.name,
        userProfileId: row.user_profile_id,
      });
    }
    if (!response.json.has_more) break;
    cursor =
      typeof response.json.last_id === 'string'
        ? response.json.last_id
        : undefined;
    if (!cursor || !entries.has(cursor) || seen.has(cursor)) return;
    seen.add(cursor);
  } while (options.isCurrent());
  return options.isCurrent() && organizationId
    ? { entries, organizationId }
    : undefined;
}

export async function connectAnthropicOrganization(
  descriptor: ApiKeyProviderDescriptor,
  key: string,
  options: ScopeOptions,
) {
  const failure = { ok: false, kind: 'workspace-required' } as const;
  if (descriptor.id !== 'anthropic-api') return failure;
  try {
    const all = await readWorkspaces(key, options);
    if (!all || !options.isCurrent()) return failure;
    const defaults = [...all.entries.values()].filter(
      row => row.name === 'Default',
    );
    if (defaults.length !== 1) return failure;
    const selected = defaults[0]!;
    // Provider documents immutable Default name; a profile-bound workspace needs
    // a separately selected user profile, which this connection does not assume.
    if (selected.name !== 'Default' || selected.userProfileId !== null)
      return failure;
    const observed: { scope?: AnthropicWorkspaceScope } = {};
    const transport =
      options.transport ?? fetchAnthropicAccountIdentityTransport;
    const catalog = await loadApiKeyModelCatalog(
      scopedApiKeyDescriptor(descriptor, selected.id),
      key,
      {
        ...options,
        requireComplete: true,
        transport: async (request, signal) => {
          const response = await transport(request, signal);
          if (response.status === 200) {
            const identity = response.accountIdentity;
            if (
              !isAnthropicOrganizationId(identity?.organizationId) ||
              identity?.workspaceId !== selected.id ||
              identity.organizationId !== all.organizationId ||
              (observed.scope &&
                observed.scope.organizationId !== identity.organizationId)
            )
              throw new ApiConnectionError('malformed');
            observed.scope = {
              organizationId: identity.organizationId,
              workspaceId: identity.workspaceId,
            };
          }
          return response;
        },
      },
    );
    if (!catalog.ok) return catalog;
    return observed.scope && options.isCurrent()
      ? { ...catalog, scope: observed.scope }
      : failure;
  } catch (error) {
    return { ok: false, kind: connectionErrorKind(error) } as const;
  }
}
