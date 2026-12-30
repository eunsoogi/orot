/** Route identifiers kept by the guarded app navigation controller. */
export type AppNavigationRoute =
  | AiFeatureRouteName
  | 'root'
  | 'overview-metric-selection'
  | 'overview-recent-changes'
  | 'recording'
  | 'saved-recordings'
  | 'medical-documents'
  | 'medical-document-detail'
  | 'saved-memory-detail'
  | 'generated-reports'
  | 'generated-report-detail'
  | 'generated-report-source'
  | 'saved-research'
  | 'recording-review'
  | 'health-records'
  | 'health-records-detail'
  | 'manual-history'
  | 'diet-meal'
  | 'diet-review'
  | 'diet-menu-analysis'
  | 'schedule'
  | 'appointments'
  | 'medical'
  | 'medical-manual'
  | 'settings-provider'
  | 'settings-accounts'
  | SettingsAccountDetailRoute
  | 'settings-display-mode'
  | 'settings-diet'
  | 'settings-privacy'
  | 'settings-privacy-consent'
  | 'settings-privacy-policy'
  | 'settings-data-sources'
  | 'settings-ai-tools'
  | 'settings-delete-data'
  | 'settings-notifications'
  | 'settings-memory'
  | 'settings-health-data'
  | 'settings-sync-status'
  | 'settings-backup';
import type { AiFeatureRouteName } from '../aiFeatures/integration/aiFeatureNavigation';

/** Reject retired names before a stale caller can add a scene to the stack.
 * The stack is held only in memory and no public URL names these routes, so
 * rejecting the name keeps the user on the current valid screen, such as the
 * Records root that used to open the date-based health records list. */
export function allowsAppNavigationRoute(name: string): boolean {
  return ![
    'appointment-preparation',
    'visit-day-questions',
    'recent-records',
    'rag-conversation',
    'health-timeline',
    'medical-document-import',
  ].includes(name);
}

import type { SettingsAccountDetailRoute } from './SettingsAccountsRoute';
