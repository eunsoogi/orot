import {
  loadAnthropicAccountCatalog,
  savedAnthropicAccountModel,
} from './anthropicAccountCatalog';
import {
  loadGoogleAccountCatalog,
  savedGoogleAccountModel,
} from './geminiAccountCatalog';
import {
  geminiDecisionsProvider,
  isGenericGeminiSelection,
} from './closedDecisions/identity';
import type { ProviderSelectionOption } from '../selection/types';
import type {
  ApiConnectionErrorKind,
  ApiHttpTransport,
  ApiKeyProviderDescriptor,
  ApiModelSummary,
} from './apiKeyProviderTypes';
import { apiKeyProviders } from './apiKeyProviderRegistry';
import {
  providerModelLifecycleAllows,
  type ModelCatalogPurpose,
} from '../modelCatalogLifecycle';
import { isSafeModelId } from './wireJson';
import type {
  ProviderSelection,
  ProviderSelectionStore,
} from '../selection/types';
import { declaredContextWindow } from '../selection/contextWindow';
import { apiKeyCredentialStore } from './apiKeyCredentialStore';
import type {
  ApiKeyCredentialStore,
  ApiKeyConsentCredential,
} from './apiKeyCredentialStore';
import { scopedApiKeyDescriptor } from './anthropicWorkspaceScope';
import { createApiKeyLanguageModelProvider } from './apiKeyLanguageModelProvider';
import { bindSelectedModelOutputMaximum } from './selectedModelMetadataAdapter';

export type ApiKeyCatalogState =
  | { readonly status: 'ready' }
  | { readonly status: 'disconnected' }
  | {
      readonly status: 'failed';
      readonly kind: ApiConnectionErrorKind | 'cancelled';
    };

export interface ApiKeySelectionDependencies {
  readonly providers?: readonly ApiKeyProviderDescriptor[];
  readonly storeFor?: (
    descriptor: ApiKeyProviderDescriptor,
  ) => ApiKeyCredentialStore;
  readonly transport?: ApiHttpTransport;
  readonly signal?: AbortSignal;
  readonly explicitRefreshProvider?: string;
  readonly lifecyclePurpose?: ModelCatalogPurpose;
}

// Keep the epoch witness on the exact adapter. It is not a grant, and a
// stale catalog response cannot label a replacement key's saved selection.
const owners = new WeakMap<
  ProviderSelectionOption['provider'],
  ApiKeyConsentCredential
>();
export function apiOptionOwner(option: ProviderSelectionOption) {
  return owners.get(option.provider);
}

/** Only the general Google route needs this witness; Decisions has its own. */
export function googleCatalogOptionCurrent(option: ProviderSelectionOption) {
  return (
    !isGenericGeminiSelection(option.provider.id, option.modelId) ||
    apiOptionOwner(option)?.isCurrent() === true
  );
}

/** Explicit Settings confirmation must not adopt a retired account catalog row. */
export function apiKeyCatalogOptionCurrent(option: ProviderSelectionOption) {
  return (
    googleCatalogOptionCurrent(option) &&
    (option.provider.id !== 'anthropic-api' ||
      apiOptionOwner(option)?.isCurrent() === true)
  );
}

/** Loads one vendor's selectable models. Each provider is bound to the credential epoch
 * read here, so a key replaced later can never be sent under this option. */
export async function loadApiKeyCatalogOptions(
  descriptor: ApiKeyProviderDescriptor,
  dependencies: ApiKeySelectionDependencies = {},
): Promise<{
  readonly state: ApiKeyCatalogState;
  readonly options: readonly ProviderSelectionOption[];
}> {
  const store = (dependencies.storeFor ?? apiKeyCredentialStore)(descriptor);
  const credential = await store.consentCredential();
  const accountCatalog =
    descriptor.id === geminiDecisionsProvider
      ? loadGoogleAccountCatalog
      : descriptor.id === 'anthropic-api'
        ? loadAnthropicAccountCatalog
        : undefined;
  if (credential && accountCatalog) {
    const catalog = await accountCatalog(
      descriptor,
      store,
      credential,
      dependencies,
    );
    return {
      state: catalog.state,
      options: catalog.models
        .filter(
          model =>
            descriptor.id !== 'anthropic-api' ||
            providerModelLifecycleAllows(
              model.lifecycle,
              dependencies.lifecyclePurpose ?? 'adoption',
            ),
        )
        .map(model =>
          apiKeyOption(
            descriptor,
            model,
            store,
            { ...credential, isCurrent: catalog.isCurrent },
            dependencies.transport,
          ),
        ),
    };
  }
  return { state: { status: 'disconnected' }, options: [] };
}

/** Both the picker and a saved text send use the same epoch-bound transport.
 * Only a fresh catalog can create a separate direct-photo capability. */
export function apiKeyOption(
  descriptor: ApiKeyProviderDescriptor,
  model: ApiModelSummary,
  store: ApiKeyCredentialStore,
  credential: ApiKeyConsentCredential,
  transport?: ApiHttpTransport,
): ProviderSelectionOption {
  const provider = createApiKeyLanguageModelProvider({
    descriptor: scopedApiKeyDescriptor(
      descriptor,
      credential.anthropicWorkspace?.workspaceId,
    ),
    modelId: model.id,
    catalogModel: model,
    modelDisplayName: model.displayName,
    requestKey: async () => {
      if (!credential.isCurrent()) return null;
      const key = await store.requestKey(credential.epoch);
      return credential.isCurrent() ? key : null;
    },
    credentialCurrent: () => credential.isCurrent(),
    resolveDeclaredOutputMaximum: bindSelectedModelOutputMaximum(
      descriptor,
      store,
      credential,
      model.id,
      transport,
    ),
    transport,
  });
  owners.set(provider, credential);
  return {
    provider,
    ...declaredContextWindow(model.contextWindowTokens),
    modelId: model.id,
    displayName: model.displayName,
    privacyBoundary: 'selected-context-remote',
    availability: { status: 'available' },
    recipient: descriptor.recipient,
    billingEntity: descriptor.billingEntity,
    catalogGroup: { id: descriptor.id, title: descriptor.displayName },
  };
}

/** Recheck the key, but never list models as a side effect of sending text. */
export async function loadSavedApiKeyOption(
  descriptor: ApiKeyProviderDescriptor,
  selection: ProviderSelection,
  _selectionStore: ProviderSelectionStore,
  dependencies: ApiKeySelectionDependencies = {},
): Promise<ProviderSelectionOption | undefined> {
  if (
    selection.providerId !== descriptor.id ||
    !isSafeModelId(selection.modelId)
  )
    return;
  const store = (dependencies.storeFor ?? apiKeyCredentialStore)(descriptor);
  const credential = await store.consentCredential();
  if (!credential) return;
  const savedModel =
    descriptor.id === geminiDecisionsProvider
      ? savedGoogleAccountModel
      : descriptor.id === 'anthropic-api'
        ? savedAnthropicAccountModel
        : undefined;
  const proof = await savedModel?.(descriptor, credential, selection.modelId);
  if (!proof) return;
  return apiKeyOption(
    descriptor,
    proof.model,
    store,
    { ...credential, isCurrent: proof.isCurrent },
    dependencies.transport,
  );
}

/** Loads every registered vendor independently; one failure never hides another. */
export async function loadApiKeySelectionOptions(
  dependencies: ApiKeySelectionDependencies = {},
): Promise<{
  readonly options: readonly ProviderSelectionOption[];
  readonly states: Readonly<Record<string, ApiKeyCatalogState>>;
}> {
  const providers = dependencies.providers ?? apiKeyProviders;
  const results = await Promise.all(
    providers.map(descriptor =>
      loadApiKeyCatalogOptions(descriptor, dependencies).catch(() => ({
        state: { status: 'failed', kind: 'unavailable' } as ApiKeyCatalogState,
        options: [] as readonly ProviderSelectionOption[],
      })),
    ),
  );
  return {
    options: results.flatMap(result => result.options),
    states: Object.fromEntries(
      providers.map((descriptor, index) => [
        descriptor.id,
        results[index]!.state,
      ]),
    ),
  };
}

export { savedApiKeySelectionOption } from './savedApiKeySelectionOption';
