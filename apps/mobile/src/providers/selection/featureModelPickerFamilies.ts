import { OPENAI_RESPONSES_PROVIDER_ID } from '../openAiResponses/openAiResponsesIdentity';
import { isCatalogDecisionsModel } from '../apiKey/closedDecisions/identity';
import { catalogDietDecisionsFamily } from '../apiKey/closedDecisions/dietPhotoAdapter';
import { apiKeyPublicModelFamilies } from '../apiKey/apiKeyPickerRoutes';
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
export { apiKeyPublicModelFamilies as vendorFamilies };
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
    apiKeyPublicModelFamilies.find(vendor => vendor.id === providerId) ??
    (item
      ? { id: item.provider.id, label: item.provider.displayName }
      : undefined)
  );
}
