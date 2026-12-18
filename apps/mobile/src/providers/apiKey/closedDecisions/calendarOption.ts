import type { ModelCatalogPurpose } from '../../modelCatalogLifecycle';
import { geminiDecisionModelSupported } from '../geminiPhotoModelCapabilities';
import {
  providerFailure,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import {
  apiKeyCredentialStore,
  type ApiKeyConsentCredential,
} from '../apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../../selection/types';
import {
  readGeminiDecisionCatalogRows,
  subscribeGeminiDecisionCatalog,
} from './decisionCatalog';
import { hasGeminiDecisionsNativePort } from './transport';
import {
  catalogDecisionsModel,
  geminiDecisionsProvider,
  type GeminiDecisionsModel,
} from './identity';

export const geminiCalendarFamily = {
  id: 'gemini-decisions',
  label: 'Google Cloud API (Decisions)',
} as const;

const descriptor = () => apiKeyProviderDescriptor(geminiDecisionsProvider);
function store() {
  const vendor = descriptor();
  return vendor && apiKeyCredentialStore(vendor);
}

type Owner = Readonly<{
  credential: ApiKeyConsentCredential;
  modelId: GeminiDecisionsModel;
  catalogCurrent: () => boolean;
  selection?: () => Promise<ProviderSelection | null>;
}>;
const owners = new WeakMap<LanguageModelProvider, Owner>();

export function calendarDecisionsFailure() {
  return providerFailure({
    code: 'provider_unavailable',
    message: 'Calendar Decisions unavailable.',
    retryable: false,
  });
}

export function subscribeCatalogCalendar(listener: () => void) {
  const stopKey = store()?.subscribe(listener, listener);
  const stopCatalog = subscribeGeminiDecisionCatalog(listener);
  return () => {
    stopKey?.();
    stopCatalog();
  };
}

export async function loadCatalogCalendarOptions(
  selection?: Owner['selection'],
  purpose: ModelCatalogPurpose = 'adoption',
): Promise<readonly ProviderSelectionOption[]> {
  if (!hasGeminiDecisionsNativePort('calendar')) return [];
  const vendor = descriptor();
  const credential = await store()?.consentCredential();
  if (
    !vendor ||
    !credential?.isCurrent() ||
    !hasGeminiDecisionsNativePort('calendar')
  )
    return [];
  const catalog = await readGeminiDecisionCatalogRows(credential);
  if (!catalog?.isCurrent()) return [];
  return catalog.rows
    .filter(row => geminiDecisionModelSupported(row.id, 'text', purpose))
    .map(row => {
      const provider: LanguageModelProvider = {
        kind: 'language-model',
        id: geminiDecisionsProvider,
        displayName: geminiCalendarFamily.label,
        capabilities: {
          inputTypes: ['text'],
          streaming: false,
          structuredOutput: true,
          toolCalling: false,
        },
        // A settings/read-only descriptor is not an invocation authority.
        async generate() {
          return calendarDecisionsFailure();
        },
      };
      owners.set(provider, {
        credential,
        selection,
        modelId: row.id,
        catalogCurrent: catalog.isCurrent,
      });
      return {
        provider,
        modelId: row.id,
        displayName: row.displayName,
        privacyBoundary: 'selected-context-remote',
        availability: { status: 'available' },
        recipient: vendor.recipient,
        billingEntity: vendor.billingEntity,
        catalogGroup: {
          id: geminiCalendarFamily.id,
          title: geminiCalendarFamily.label,
        },
      };
    });
}

export async function loadCatalogCalendarOption(
  selection?: Owner['selection'],
  modelId: GeminiDecisionsModel = catalogDecisionsModel,
) {
  const options = await loadCatalogCalendarOptions(selection, 'saved');
  return options.find(
    option =>
      option.modelId === modelId && catalogCalendarOptionCurrent(option),
  );
}

/** The exact option only; a generic model catalog may not manufacture this witness. */
export function catalogCalendarOptionCurrent(option: ProviderSelectionOption) {
  const owner = owners.get(option.provider);
  return (
    owner?.modelId === option.modelId &&
    owner?.catalogCurrent() === true &&
    hasGeminiDecisionsNativePort('calendar')
  );
}

export function geminiCalendarInvocationOwner(provider: LanguageModelProvider) {
  const owner = owners.get(provider);
  const recipient = descriptor()?.recipient;
  if (!owner?.selection || !recipient) return;
  return { ...owner, selection: owner.selection, recipient };
}
