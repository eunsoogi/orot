import {
  beginApiKeyAccountCatalogRefresh,
  readApiKeyAccountCatalog,
} from './apiKeyAccountCatalog';
import type {
  ApiKeyConsentCredential,
  ApiKeyCredentialStore,
} from './apiKeyCredentialStore';
import { scopedApiKeyDescriptor } from './anthropicWorkspaceScope';
import { loadApiKeyModelCatalog } from './apiKeyModelCatalog';
import { isRecord, isSafeModelId } from './wireJson';
import { declaredPositiveReportMaximum } from '@orot/model-runtime';
import { declaredContextWindow } from '../selection/contextWindow';
import { providerModelLifecycleAllows } from '../modelCatalogLifecycle';
import type {
  ApiKeyProviderDescriptor,
  ApiModelSummary,
} from './apiKeyProviderTypes';
import type {
  ApiKeyCatalogState,
  ApiKeySelectionDependencies,
} from './apiKeySelectionOptions';

type Catalog = {
  readonly state: ApiKeyCatalogState;
  readonly models: readonly ApiModelSummary[];
  isCurrent(): boolean;
};

async function cached(
  descriptor: ApiKeyProviderDescriptor,
  credential: ApiKeyConsentCredential,
  state: ApiKeyCatalogState,
): Promise<Catalog> {
  const proof = await readApiKeyAccountCatalog(descriptor, credential);
  return {
    state,
    models: proof?.isCurrent() ? proof.models : [],
    isCurrent: () => proof?.isCurrent() === true,
  };
}

/** Claude Messages listing supplies lifecycle and exact model capabilities.
 * Keep the preceding complete list only for transient errors under the same
 * credential. Reading or saving a choice does not make an implicit request. */
export async function loadAnthropicAccountCatalog(
  descriptor: ApiKeyProviderDescriptor,
  store: ApiKeyCredentialStore,
  credential: ApiKeyConsentCredential,
  dependencies: ApiKeySelectionDependencies,
): Promise<Catalog> {
  if (dependencies.explicitRefreshProvider !== descriptor.id)
    return cached(descriptor, credential, { status: 'ready' });

  const refresh = beginApiKeyAccountCatalogRefresh(
    descriptor,
    credential,
    dependencies.signal,
  );
  const cancelled: Catalog = {
    state: { status: 'failed', kind: 'cancelled' },
    models: [],
    isCurrent: () => false,
  };
  const key = await store.requestKey(credential.epoch);
  if (!refresh.current()) return cancelled;
  if (!key) return { ...cancelled, state: { status: 'disconnected' } };
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  const listed = await loadApiKeyModelCatalog(
    scopedApiKeyDescriptor(
      descriptor,
      credential.anthropicWorkspace?.workspaceId,
    ),
    key,
    {
      // Pages are expected to contain unique IDs. Conflicting raw lifecycle or
      // capability rows must not preserve the first page's obsolete positive.
      observeModelPage: page => {
        if (!isRecord(page) || !Array.isArray(page.data)) return;
        for (const row of page.data) {
          if (!isRecord(row) || row.type !== 'model' || !isSafeModelId(row.id))
            continue;
          if (seen.has(row.id)) ambiguous.add(row.id);
          seen.add(row.id);
        }
      },
      transport: dependencies.transport,
      signal: dependencies.signal,
      requireComplete: true,
      isCurrent: refresh.current,
    },
  );
  if (!refresh.current()) return cancelled;

  if (!listed.ok) {
    // A confirmed authentication/permission denial is not a usable stale list.
    if (
      listed.kind === 'invalid-key' ||
      listed.kind === 'permission' ||
      listed.kind === 'workspace-required'
    )
      await refresh.remember([]);
    return refresh.current()
      ? cached(descriptor, credential, { status: 'failed', kind: listed.kind })
      : cancelled;
  }
  const retained = await refresh.remember(
    listed.models.filter(model => !ambiguous.has(model.id)),
  );
  return refresh.current()
    ? cached(
        descriptor,
        credential,
        retained
          ? { status: 'ready' }
          : { status: 'failed', kind: 'unavailable' },
      )
    : cancelled;
}

export async function savedAnthropicAccountModel(
  descriptor: ApiKeyProviderDescriptor,
  credential: ApiKeyConsentCredential,
  id: string,
) {
  const proof = await readApiKeyAccountCatalog(descriptor, credential);
  if (!proof?.isCurrent()) return;
  const found = proof.models.find(model => model.id === id);
  if (!found || !providerModelLifecycleAllows(found.lifecycle, 'saved')) return;
  // The saved text path has no direct photo/document port. The Menu resolver
  // still consumes the exact classified account option with its photo grant.
  const { displayName, contextWindowTokens, publicSearch } = found;
  return {
    model: {
      id,
      displayName,
      ...declaredContextWindow(contextWindowTokens),
      ...declaredPositiveReportMaximum(found.reportOutputMaximum),
      ...(publicSearch ? { publicSearch: true as const } : {}),
    },
    isCurrent: proof.isCurrent,
  };
}
