/** Destinations retained beneath source and provider overlays in the AI flow. */
export type FeatureScreenRoute =
  | 'overview-daily-summary'
  | 'overview-health-summary'
  | 'overview-disease-possibilities'
  | 'health-summary'
  | 'daily-report'
  | 'saved-analysis'
  | 'saved-visit-questions'
  | 'entry'
  | 'visit-questions'
  | 'disease-hypotheses'
  | 'conversation-follow-up'
  | 'conversation-history'
  | 'summary-history'
  | 'external-evidence';

/** Names accepted by the shared route controller for the complete AI flow. */
export type AiFeatureRouteName =
  'app-home' | FeatureScreenRoute | 'source-detail' | 'provider-selection';

export function isFeatureScreenRoute(
  route: AiFeatureRouteName,
): route is FeatureScreenRoute {
  return (
    route === 'overview-daily-summary' ||
    route === 'overview-health-summary' ||
    route === 'overview-disease-possibilities' ||
    route === 'health-summary' ||
    route === 'daily-report' ||
    route === 'saved-analysis' ||
    route === 'saved-visit-questions' ||
    route === 'entry' ||
    route === 'visit-questions' ||
    route === 'disease-hypotheses' ||
    route === 'conversation-follow-up' ||
    route === 'conversation-history' ||
    route === 'summary-history' ||
    route === 'external-evidence'
  );
}
