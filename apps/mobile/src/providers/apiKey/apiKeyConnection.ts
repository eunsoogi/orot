import type {
  ApiConnectionErrorKind,
  ApiHttpTransport,
} from './apiKeyProviderTypes';
import { isAcceptableApiKey } from './apiKeyCredentialStore';
import type { ApiKeyCredentialStore } from './apiKeyCredentialStore';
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
  const catalog = await loadApiKeyModelCatalog(
    store.descriptor,
    apiKey,
    dependencies,
  );
  if (!catalog.ok) return { status: 'failed', kind: catalog.kind };
  if (dependencies.signal?.aborted)
    return { status: 'failed', kind: 'cancelled' };
  try {
    await store.saveKey(apiKey);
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
  try {
    apiKey = await store.requestKey();
  } catch {
    return { status: 'failed', kind: 'storage' };
  }
  if (!apiKey) return { status: 'disconnected' };
  const catalog = await loadApiKeyModelCatalog(
    store.descriptor,
    apiKey,
    dependencies,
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
