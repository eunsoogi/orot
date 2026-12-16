import {
  providerFailure,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import {
  apiKeyCredentialStore,
  type ApiKeyConsentCredential,
} from '../apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../apiKey/apiKeyProviderRegistry';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../selection/types';
import {
  readGeminiDecisionCatalog,
  subscribeGeminiDecisionCatalog,
} from './geminiDecisionCatalog';
import { hasGeminiDecisionsNativePort } from './geminiDecisionsTransport';
import {
  geminiDecisionsModel,
  geminiDecisionsProvider,
} from './geminiDecisionsIdentity';

export const geminiCalendarFamily = {
  id: 'gemini-decisions',
  label: 'Gemini API - Decisions',
} as const;

const descriptor = () => apiKeyProviderDescriptor(geminiDecisionsProvider);
function store() {
  const vendor = descriptor();
  return vendor && apiKeyCredentialStore(vendor);
}

type Owner = Readonly<{
  credential: ApiKeyConsentCredential;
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

export function subscribeGeminiCalendar(listener: () => void) {
  const stopKey = store()?.subscribe(listener, listener);
  const stopCatalog = subscribeGeminiDecisionCatalog(listener);
  return () => {
    stopKey?.();
    stopCatalog();
  };
}

export async function loadGeminiCalendarOption(
  selection?: Owner['selection'],
): Promise<ProviderSelectionOption | undefined> {
  if (!hasGeminiDecisionsNativePort('calendar')) return;
  const vendor = descriptor();
  const credential = await store()?.consentCredential();
  if (
    !vendor ||
    !credential?.isCurrent() ||
    !hasGeminiDecisionsNativePort('calendar')
  )
    return;
  const catalog = await readGeminiDecisionCatalog(credential);
  if (!catalog?.isCurrent()) return;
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
    catalogCurrent: catalog.isCurrent,
  });
  return {
    provider,
    modelId: geminiDecisionsModel,
    displayName: catalog.row.displayName,
    privacyBoundary: 'selected-context-remote',
    availability: { status: 'available' },
    recipient: vendor.recipient,
    billingEntity: vendor.billingEntity,
    catalogGroup: {
      id: geminiCalendarFamily.id,
      title: geminiCalendarFamily.label,
    },
  };
}

/** The exact option only; a generic model catalog may not manufacture this witness. */
export function geminiCalendarOptionCurrent(option: ProviderSelectionOption) {
  return (
    option.modelId === geminiDecisionsModel &&
    owners.get(option.provider)?.catalogCurrent() === true &&
    hasGeminiDecisionsNativePort('calendar')
  );
}

export function geminiCalendarInvocationOwner(provider: LanguageModelProvider) {
  const owner = owners.get(provider);
  const recipient = descriptor()?.recipient;
  if (!owner?.selection || !recipient) return;
  return { ...owner, selection: owner.selection, recipient };
}
