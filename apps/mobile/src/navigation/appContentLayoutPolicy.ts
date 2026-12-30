import { isRegistryApiKeyAccountRoute } from '../providers/apiKey/apiKeyAccountNavigation';
import type { NavigationRoute } from './navigationController';
import type { NavigationRootTabs } from './rootTabs';

export type NavigationRouteLayoutPolicy<Name extends string> =
  | 'scene'
  | 'screen'
  | ((
      route: NavigationRoute<Name>,
      rootTabs?: NavigationRootTabs,
    ) => 'scene' | 'screen');

/** Gives screens with their own measured panels the full usable content lane. */
export const appContentLayoutOwner: NavigationRouteLayoutPolicy<string> = (
  route: NavigationRoute<string>,
  rootTabs?: NavigationRootTabs,
): 'scene' | 'screen' => {
  // Root tabs keep the root route name while their active screen owns layout.
  // Provider settings reflows local and connected models within measured regions.
  // Health detail panels resolve against the actual native usable regions.
  // Account management measures its connection and action panels within the full route lane.
  // Appointment entry routes share the screen that measures list and selected-detail panels.
  // Classification measures its overview and candidate panels from usable geometry.
  // The saved library owns a measured list and summary that share that usable geometry.
  // Sync measures its status, backup and recovery panels against the actual usable regions.
  // Health data settings owns its category selection and save controls.
  // Every conversation entry measures its own content inside the full usable lane.
  // Source detail measures its selector and saved-content panels against native usable regions.
  return route.name === 'settings-provider' ||
    route.name === 'settings-accounts' ||
    route.name === 'settings-account-chatgpt' ||
    route.name === 'settings-account-openai-api' ||
    isRegistryApiKeyAccountRoute(route.name) ||
    route.name === 'appointments' ||
    // Menu analysis centers its progress ring in the usable lane; consent scrolls inside it.
    route.name === 'diet-menu-analysis' ||
    route.name === 'medical-manual' ||
    route.name === 'medical' ||
    route.name === 'health-records' ||
    route.name === 'health-records-detail' ||
    route.name === 'settings-health-data' ||
    route.name === 'saved-recordings' ||
    route.name === 'schedule' ||
    route.name === 'medical-documents' ||
    route.name === 'medical-document-detail' ||
    route.name === 'visit-questions' ||
    // Literature search measures query and selected-source panels across the usable regions.
    route.name === 'external-evidence' ||
    // Conversation history measures its read-only transcript as one screen-owned layout.
    route.name === 'conversation-history' ||
    route.name === 'entry' ||
    route.name === 'health-summary' ||
    route.name === 'overview-daily-summary' ||
    route.name === 'overview-health-summary' ||
    route.name === 'overview-disease-possibilities' ||
    // The conversation page chooses a native usable region for its single scroll owner.
    route.name === 'conversation-follow-up' ||
    route.name === 'recording' ||
    // The recording review route already measures playback, transcript, and review panels together.
    route.name === 'recording-review' ||
    route.name === 'settings-diet' ||
    route.name === 'settings-privacy' ||
    route.name === 'settings-privacy-consent' ||
    route.name === 'settings-privacy-policy' ||
    route.name === 'settings-data-sources' ||
    route.name === 'settings-ai-tools' ||
    route.name === 'settings-delete-data' ||
    route.name === 'settings-display-mode' ||
    route.name === 'settings-notifications' ||
    route.name === 'settings-memory' ||
    route.name === 'settings-sync-status' ||
    route.name === 'settings-backup' ||
    route.name === 'disease-hypotheses' ||
    route.name === 'source-detail' ||
    route.name === 'generated-report-source' ||
    (route.name === 'root' &&
      (rootTabs?.activeTab === 'overview' ||
        rootTabs?.activeTab === 'diet' ||
        rootTabs?.activeTab === 'records' ||
        rootTabs?.activeTab === 'conversation' ||
        rootTabs?.activeTab === 'settings'))
    ? 'screen'
    : 'scene';
};

/** Root pages and selected detail routes use exactly one route-scoped scroll owner. */
export function appRouteIsScrollable(
  route: NavigationRoute<string>,
  activeTab: string,
): boolean {
  return (
    [
      'overview-metric-selection',
      'overview-recent-changes',
      'medical-document-detail',
      'saved-memory-detail',
      'manual-history',
      'generated-reports',
      'generated-report-detail',
      'saved-research',
      'diet-meal',
      'diet-review',
    ].includes(route.name) ||
    (route.name === 'root' &&
      ['overview', 'diet', 'records', 'settings'].includes(activeTab))
  );
}
