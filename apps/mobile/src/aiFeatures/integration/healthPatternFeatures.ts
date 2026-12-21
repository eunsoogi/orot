import { createPatternRecommendations } from './healthPatternRecommendations';
import { createOwnedHealthPatternRoute } from './ownedHealthPatternRoute';

/** One existing feature factory shares the selected provider, consent and
 * shared tool list across recommendation and comparison. */
export function createHealthPatternFeatures(
  ...[consent, selectedAi, tools]: Parameters<
    typeof createPatternRecommendations
  >
) {
  return {
    ...createPatternRecommendations(consent, selectedAi, tools),
    healthPatternRoute: createOwnedHealthPatternRoute({
      consent,
      selectedAi,
      tools,
    }),
  };
}
