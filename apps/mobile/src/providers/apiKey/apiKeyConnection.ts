import type {
  ApiConnectionErrorKind,
  ApiHttpTransport,
} from './apiKeyProviderTypes';
import { isAcceptableApiKey } from './apiKeyCredentialStore';
import type { ApiKeyCredentialStore } from './apiKeyCredentialStore';
import { connectAnthropicOrganization } from './anthropicOrganizationConnection';
import {
  scopedApiKeyDescriptor,
  validAnthropicWorkspaceScope,
} from './anthropicWorkspaceScope';
import { loadApiKeyModelCatalog } from './apiKeyModelCatalog';

export type ApiKeyConnectionResult =
  | { readonly status: 'connected'; readonly modelCount: number }
  | { readonly status: 'disconnected' }
  | {
      readonly status: 'failed';
      readonly kind:
        ApiConnectionErrorKind | 'cancelled' | 'invalid-key-format' | 'storage';
    };

interface ConnectionDependencies {
  readonly transport?: ApiHttpTransport;
  readonly signal?: AbortSignal;
  readonly isCurrent?: () => boolean;
}

/** Verifies a new key against the vendor's model catalog before storing it. A rejected
 * key is never written, so a typo cannot replace a working credential. The catalog call
 * sends only the key; no health data or conversation content leaves the device here. */
export async function connectApiKey(
  store: ApiKeyCredentialStore,
  key: string,
  dependencies: ConnectionDependencies = {},
): Promise<ApiKeyConnectionResult> {
  const apiKey = key.trim();
  if (!isAcceptableApiKey(apiKey))
    return { status: 'failed', kind: 'invalid-key' };
  const witness = store.credentialMutation.capture();
  const isCurrent = () =>
    !dependencies.signal?.aborted &&
    dependencies.isCurrent?.() !== false &&
    witness?.() === true;
  if (!isCurrent()) return { status: 'failed', kind: 'cancelled' };
  const initial = await loadApiKeyModelCatalog(store.descriptor, apiKey, {
    ...dependencies,
    isCurrent,
  });
  const catalog =
    !initial.ok && initial.kind === 'workspace-required' && isCurrent()
      ? await connectAnthropicOrganization(store.descriptor, apiKey, {
          ...dependencies,
          isCurrent,
        })
      : initial;
  if (!catalog.ok) return { status: 'failed', kind: catalog.kind };
  if (!isCurrent()) return { status: 'failed', kind: 'cancelled' };
  try {
    if ('scope' in catalog) {
      if (!validAnthropicWorkspaceScope(catalog.scope))
        return { status: 'failed', kind: 'malformed' };
      await store.saveKey(apiKey, catalog.scope);
    } else await store.saveKey(apiKey);
  } catch {
    return { status: 'failed', kind: 'storage' };
  }
  return { status: 'connected', modelCount: catalog.models.length };
}

/** Re-checks the stored key, for example after the vendor revoked it or a limit reset. */
export async function checkApiKeyConnection(
  store: ApiKeyCredentialStore,
  dependencies: ConnectionDependencies = {},
): Promise<ApiKeyConnectionResult> {
  let apiKey: string | null;
  const credential = await store.consentCredential();
  if (!credential) return { status: 'disconnected' };
  try {
    apiKey = await store.requestKey(credential.epoch);
  } catch {
    return { status: 'failed', kind: 'storage' };
  }
  if (!apiKey) return { status: 'disconnected' };
  const catalog = await loadApiKeyModelCatalog(
    scopedApiKeyDescriptor(
      store.descriptor,
      credential.anthropicWorkspace?.workspaceId,
    ),
    apiKey,
    { ...dependencies, isCurrent: credential.isCurrent },
  );
  return catalog.ok
    ? { status: 'connected', modelCount: catalog.models.length }
    : { status: 'failed', kind: catalog.kind };
}

export async function disconnectApiKey(
  store: ApiKeyCredentialStore,
): Promise<ApiKeyConnectionResult> {
  try {
    await store.removeKey();
    return { status: 'disconnected' };
  } catch {
    return { status: 'failed', kind: 'storage' };
  }
}
