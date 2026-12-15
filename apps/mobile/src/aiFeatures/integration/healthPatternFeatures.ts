import { createPatternRecommendations } from './healthPatternRecommendations';
import { createOwnedHealthPatternRoute } from './ownedHealthPatternRoute';

/** One existing feature factory shares the selected provider and consent across recommendation and comparison. */
export function createHealthPatternFeatures(
  ...[consent, selectedAi]: Parameters<typeof createPatternRecommendations>
) {
  return {
    ...createPatternRecommendations(consent, selectedAi),
    healthPatternRoute: createOwnedHealthPatternRoute({ consent, selectedAi }),
  };
}
