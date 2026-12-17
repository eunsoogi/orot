import { OPENAI_RESPONSES_PROVIDER_ID } from '../openAiResponses/openAiResponsesIdentity';
import {
  geminiDecisionsProvider,
  isCatalogDecisionsModel,
} from '../apiKey/closedDecisions/identity';
import { catalogDietDecisionsFamily } from '../apiKey/closedDecisions/dietPhotoAdapter';
import { apiKeyProviders } from '../apiKey/apiKeyProviderRegistry';
import { isCalendarDecisionsProvider } from '../calendarDecisions/calendarDecisionsIdentity';
import { calendarDecisionsProviderLabel } from '../../calendarModelSettings/calendarDecisionsPresentation';
import type { ProviderSelectionOption } from './types';

export const responsesFamily = {
  id: OPENAI_RESPONSES_PROVIDER_ID,
  label: 'OpenAI API (Responses)',
};
export const decisionsFamily = {
  id: 'calendar-decisions',
  label: calendarDecisionsProviderLabel,
};
export type FeatureModelRoute = 'conversation' | 'calendar' | 'diet' | 'menu';
export const vendorFamilies = apiKeyProviders.map(({ id, displayName }) => ({
  id,
  // These are the public APIs actually used, not equivalent names for a generic mode.
  label:
    id === 'anthropic-api'
      ? 'Claude API (Messages)'
      : id === geminiDecisionsProvider
        ? 'Gemini API (Generate Content)'
        : displayName,
}));
export function featureModelFamily(
  providerId: string,
  item?: ProviderSelectionOption,
) {
  if (providerId === OPENAI_RESPONSES_PROVIDER_ID) return responsesFamily;
  if (isCalendarDecisionsProvider(providerId)) return decisionsFamily;
  if (providerId.startsWith('apple-')) return { id: 'apple', label: 'Apple' };
  if (providerId.startsWith('chatgpt-plan:'))
    return { id: 'chatgpt', label: 'ChatGPT' };
  if (item && isCatalogDecisionsModel(providerId, item.modelId))
    return catalogDietDecisionsFamily;
  return (
    vendorFamilies.find(vendor => vendor.id === providerId) ??
    (item
      ? { id: item.provider.id, label: item.provider.displayName }
      : undefined)
  );
}
