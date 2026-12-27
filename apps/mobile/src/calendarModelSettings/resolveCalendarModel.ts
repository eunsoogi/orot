import { requiresClassificationReselection } from '../providers/selection/classificationRoutePolicy';
import { resolveSelectedAiProvider } from '../aiFeatures/integration/provider';
import type {
  SelectedAiResolution,
  SelectedAiResolverOptions,
} from '../aiFeatures/integration/provider';
import { loadCatalogCalendarOption } from '../providers/apiKey/closedDecisions/calendarOption';
import { isCatalogDecisionsModel } from '../providers/apiKey/closedDecisions/identity';
import { calendarModelStore } from './calendarModelStore';
import { isCalendarDecisionsProvider } from '../providers/calendarDecisions/calendarDecisionsIdentity';
import { resolveCalendarDecisions } from '../providers/calendarDecisions/resolveCalendarDecisions';
import { providerSupportsApiKeyFeature } from '../providers/apiKey/apiKeyProviderRegistry';

/** Calendar classification never inherits or rewrites the conversation destination. */
export async function resolveCalendarModel(
  options: SelectedAiResolverOptions = {},
): Promise<SelectedAiResolution> {
  const store = options.selectionStore ?? calendarModelStore;
  try {
    const selection = await store.load();
    if (
      !selection ||
      requiresClassificationReselection(selection.providerId, selection.modelId)
    )
      return { status: 'selection-required' };
    if (isCatalogDecisionsModel(selection.providerId, selection.modelId)) {
      const option = await loadCatalogCalendarOption(
        () => store.load(),
        selection.modelId,
      );
      return option?.recipient
        ? {
            status: 'ready',
            selection,
            option,
            provider: option.provider,
            modelId: selection.modelId,
            recipient: option.recipient,
            remoteProcessing: true,
          }
        : { status: 'unavailable' };
    }
    // A stored choice from a provider without calendar support never routes data.
    if (
      !providerSupportsApiKeyFeature(
        selection.providerId,
        'calendarClassification',
      )
    )
      return { status: 'unavailable' };
    if (!isCalendarDecisionsProvider(selection.providerId)) {
      // Resolve the exact inspected choice once; a second Keychain read could mix destinations.
      return resolveSelectedAiProvider({
        ...options,
        // Classification sizes nothing from the model's window.
        allowPendingContext: true,
        selectionStore: {
          load: async () => selection,
          save: value => store.save(value),
          clear: () => store.clear(),
        },
      });
    }
    return await resolveCalendarDecisions(selection, store);
  } catch {
    return { status: 'unavailable' };
  }
}
