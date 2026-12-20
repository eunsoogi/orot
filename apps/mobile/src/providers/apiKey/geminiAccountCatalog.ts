import type { ModelCatalogPurpose } from '../modelCatalogLifecycle';
import {
  beginApiKeyAccountCatalogRefresh,
  readApiKeyAccountCatalog,
} from './apiKeyAccountCatalog';
import { beginGeminiDecisionCatalogRefresh } from './closedDecisions/decisionCatalog';
import { loadApiKeyModelCatalog } from './apiKeyModelCatalog';
import { observeGeminiConversationMethods } from './geminiCatalogPage';
import {
  geminiConversationModelSupported,
  geminiPhotoModelCapabilities,
} from './geminiPhotoModelCapabilities';
import type {
  ApiKeyCatalogState,
  ApiKeySelectionDependencies,
} from './apiKeySelectionOptions';
import type {
  ApiKeyProviderDescriptor,
  ApiModelSummary,
} from './apiKeyProviderTypes';
import type {
  ApiKeyConsentCredential,
  ApiKeyCredentialStore,
} from './apiKeyCredentialStore';

type Catalog = {
  state: ApiKeyCatalogState;
  models: readonly ApiModelSummary[];
  isCurrent: () => boolean;
};

async function cached(
  descriptor: ApiKeyProviderDescriptor,
  credential: ApiKeyConsentCredential,
  state: ApiKeyCatalogState,
  purpose: ModelCatalogPurpose,
): Promise<Catalog> {
  const proof = await readApiKeyAccountCatalog(descriptor, credential);
  const models = proof?.isCurrent() ? proof.models : [];
  return {
    state,
    isCurrent: () => proof?.isCurrent() === true,
    models: models.flatMap(model =>
      geminiConversationModelSupported(model.id, purpose)
        ? [
            {
              ...textCatalogModel(model),
              ...geminiPhotoModelCapabilities(model.id),
            },
          ]
        : [],
    ),
  };
}

/** Do not reuse stored feature flags across evidence revisions. Reapply the
 * capability for this purpose after reading the exact current account row. */
function textCatalogModel(model: ApiModelSummary) {
  const { id, displayName, contextWindowTokens } = model;
  return {
    id,
    displayName,
    ...(contextWindowTokens !== undefined && { contextWindowTokens }),
  };
}

/** General eligibility never manufactures the dedicated Decisions option.
 * Preserve its existing explicit catalog witness from the same raw API pages. */
export async function loadGoogleAccountCatalog(
  descriptor: ApiKeyProviderDescriptor,
  store: ApiKeyCredentialStore,
  credential: ApiKeyConsentCredential,
  dependencies: ApiKeySelectionDependencies,
): Promise<Catalog> {
  const currentCatalog = (state: ApiKeyCatalogState) =>
    cached(
      descriptor,
      credential,
      state,
      dependencies.lifecyclePurpose ?? 'adoption',
    );
  if (dependencies.explicitRefreshProvider !== descriptor.id)
    return currentCatalog({ status: 'ready' });
  const ticket = beginApiKeyAccountCatalogRefresh(
    descriptor,
    credential,
    dependencies.signal,
  );
  const key = await store.requestKey(credential.epoch);
  if (!key || !ticket.current())
    return {
      state: { status: 'disconnected' },
      models: [],
      isCurrent: () => false,
    };
  const decisions = beginGeminiDecisionCatalogRefresh(
    { ...credential, isCurrent: ticket.current },
    dependencies.signal,
  );
  const methods = observeGeminiConversationMethods();
  const result = await loadApiKeyModelCatalog(descriptor, key, {
    observeModelPage(page) {
      methods.observe(page);
      decisions.observe(page);
    },
    transport: dependencies.transport,
    signal: dependencies.signal,
    requireComplete: true,
    isCurrent: ticket.current,
  });
  const cancelled: Catalog = {
    state: { status: 'failed', kind: 'cancelled' },
    models: [],
    isCurrent: () => false,
  };
  if (!ticket.current()) return cancelled;
  if (!result.ok) {
    // Both routes depend on this same credential and explicit catalog call.
    // A confirmed denial withdraws both receipts without admitting partial rows.
    if (result.kind === 'invalid-key' || result.kind === 'permission')
      await Promise.all([ticket.remember([]), decisions.withdraw()]);
    if (!ticket.current()) return cancelled;
    return currentCatalog({
      status: 'failed',
      kind: result.kind,
    });
  }
  const retained = await ticket.remember(
    result.models.filter(model => methods.allows(model.id)),
  );
  if (decisions.current()) await decisions.publish().catch(() => {});
  if (!ticket.current()) return cancelled;
  return currentCatalog(
    retained ? { status: 'ready' } : { status: 'failed', kind: 'unavailable' },
  );
}

/** Saved Conversation resolution has no refresh side effect and can attach
 * a text adapter only. Menu has its own explicitly allowed image request. */
export async function savedGoogleAccountModel(
  descriptor: ApiKeyProviderDescriptor,
  credential: ApiKeyConsentCredential,
  id: string,
) {
  const proof = await readApiKeyAccountCatalog(descriptor, credential);
  if (!proof?.isCurrent() || !geminiConversationModelSupported(id, 'saved'))
    return;
  const model = proof.models.find(item => item.id === id);
  return model
    ? { model: textCatalogModel(model), isCurrent: proof.isCurrent }
    : undefined;
}
