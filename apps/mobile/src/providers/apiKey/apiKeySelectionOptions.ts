import {
  observeGeminiDecisionModel,
  rememberGeminiDecisionCatalog,
} from '../geminiDecisions/geminiDecisionCatalog';
import type { ProviderSelectionOption } from '../selection/types';
import type {
  ApiConnectionErrorKind,
  ApiHttpTransport,
  ApiKeyProviderDescriptor,
  ApiModelSummary,
} from './apiKeyProviderTypes';
import {
  apiKeyProviderDescriptor,
  apiKeyProviders,
} from './apiKeyProviderRegistry';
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
import { loadApiKeyModelCatalog } from './apiKeyModelCatalog';
import { createApiKeyLanguageModelProvider } from './apiKeyLanguageModelProvider';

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
  const apiKey = credential ? await store.requestKey(credential.epoch) : null;
  if (!credential || !apiKey)
    return { state: { status: 'disconnected' }, options: [] };
  const recordDecision =
    descriptor.id === 'gemini-api' &&
    dependencies.explicitRefreshProvider === descriptor.id;
  let decision: ReturnType<typeof observeGeminiDecisionModel>;
  const catalog = await loadApiKeyModelCatalog(descriptor, apiKey, {
    ...(recordDecision
      ? {
          observeModelPage: json => {
            decision ??= observeGeminiDecisionModel(json);
          },
        }
      : {}),
    transport: dependencies.transport,
    signal: dependencies.signal,
  });
  if (!catalog.ok)
    return { state: { status: 'failed', kind: catalog.kind }, options: [] };
  if (recordDecision)
    await rememberGeminiDecisionCatalog(
      credential,
      decision ?? null,
      dependencies.signal,
    ).catch(() => {});
  return {
    state: { status: 'ready' },
    options: catalog.models.map(model =>
      apiKeyOption(
        descriptor,
        model,
        store,
        credential,
        dependencies.transport,
      ),
    ),
  };
}

/** Both the picker and a saved text send use the same epoch-bound transport.
 * Only a fresh catalog can create a separate direct-photo capability. */
function apiKeyOption(
  descriptor: ApiKeyProviderDescriptor,
  model: ApiModelSummary,
  store: ApiKeyCredentialStore,
  credential: ApiKeyConsentCredential,
  transport?: ApiHttpTransport,
): ProviderSelectionOption {
  const provider = createApiKeyLanguageModelProvider({
    descriptor,
    modelId: model.id,
    catalogModel: model,
    modelDisplayName: model.displayName,
    requestKey: () => store.requestKey(credential.epoch),
    credentialCurrent: () => credential.isCurrent(),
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
  selectionStore: ProviderSelectionStore,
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
  const saved = await selectionStore
    .loadTextModel?.(selection)
    .catch(() => undefined);
  if (!credential.isCurrent()) return;
  const model = saved?.epoch === credential.epoch ? saved : undefined;
  return apiKeyOption(
    descriptor,
    {
      id: selection.modelId,
      displayName: selection.modelId,
      ...declaredContextWindow(model?.contextWindowTokens),
      ...(model?.publicSearch ? { publicSearch: true } : {}),
    },
    store,
    credential,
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

/** A display-only row for a saved registry choice whose catalog has not loaded (still
 * loading, offline or failed), so its section and selection mark stay visible. It holds
 * no key and is never selectable. A vendor known to be disconnected gets no row. */
export function savedApiKeySelectionOption(
  saved: { readonly providerId: string; readonly modelId: string } | null,
  states: Readonly<Record<string, ApiKeyCatalogState>> | undefined,
): ProviderSelectionOption | undefined {
  const descriptor = saved
    ? apiKeyProviderDescriptor(saved.providerId)
    : undefined;
  if (!saved || !descriptor) return undefined;
  if (states?.[descriptor.id]?.status === 'disconnected') return undefined;
  return {
    provider: createApiKeyLanguageModelProvider({
      descriptor,
      modelId: saved.modelId,
      modelDisplayName: saved.modelId,
      requestKey: async () => null,
    }),
    modelId: saved.modelId,
    displayName: saved.modelId,
    privacyBoundary: 'selected-context-remote',
    availability: { status: 'unavailable', message: '' },
    recipient: descriptor.recipient,
    billingEntity: descriptor.billingEntity,
    catalogGroup: { id: descriptor.id, title: descriptor.displayName },
  };
}
