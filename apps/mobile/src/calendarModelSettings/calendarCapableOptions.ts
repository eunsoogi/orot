import { requiresClassificationReselection } from '../providers/selection/classificationRoutePolicy';
import { providerSupportsApiKeyFeature } from '../providers/apiKey/apiKeyProviderRegistry';
import type { ProviderSelectionOption } from '../providers/selection/types';

/** Calendar candidates come from the shared conversation list minus every provider
 * whose registry entry lists calendar classification as unsupported, so the settings
 * copy and the Calendar tab read the same registry value. */
export function calendarCapableOptions(
  options: readonly ProviderSelectionOption[],
): readonly ProviderSelectionOption[] {
  return options.filter(
    option =>
      !requiresClassificationReselection(option.provider.id, option.modelId) &&
      providerSupportsApiKeyFeature(
        option.provider.id,
        'calendarClassification',
      ),
  );
}
