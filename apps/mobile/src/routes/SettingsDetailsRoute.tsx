import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../providers/selection';
import type { AiFeatureServiceDependencies } from '../aiFeatures/integration/featureServices';
import type { NavigationRouteActions } from '../navigation/NavigationRouteAdapter';
import { SettingsAccountsRoute } from './SettingsAccountsRoute';
import { SettingsAiToolsRoute } from './SettingsAiToolsRoute';
import { SettingsDataSourcesRoute } from './SettingsDataSourcesRoute';
import { SettingsDisplayModeRoute } from './SettingsDisplayModeRoute';
import { SettingsMemoryRoute } from './SettingsMemoryRoute';
import { SettingsNotificationsRoute } from './SettingsNotificationsRoute';
import { SettingsPermissionsAndSyncRoute } from './SettingsPermissionsAndSyncRoute';
import { SettingsPrivacyRoute } from './SettingsPrivacyRoute';
import { SettingsProviderRoute } from './SettingsProviderRoute';
import { SettingsSyncStatusRoute } from './SettingsSyncStatusRoute';
import { SettingsBackupRoute } from './SettingsBackupRoute';
import type { AppNavigationRoute } from './appNavigationRoute';
import type { CalendarAutoSyncActions } from '../calendar/useCalendarAutoSync';

interface SettingsDetailsRouteProps {
  readonly route: AppNavigationRoute;
  readonly actions: NavigationRouteActions<AppNavigationRoute>;
  readonly calendarSync: CalendarAutoSyncActions;
  readonly serviceDependencies?: AiFeatureServiceDependencies;
  readonly onSelectionCommitted: (
    selection: ProviderSelection,
    provider: ProviderSelectionOption['provider'],
  ) => void;
}

/** Keeps Settings-only destinations in the shared guarded app route stack. */
export function SettingsDetailsRoute({
  route,
  actions,
  calendarSync,
  serviceDependencies,
  onSelectionCommitted,
}: SettingsDetailsRouteProps) {
  switch (route) {
    case 'settings-provider':
      return (
        <SettingsProviderRoute
          actions={actions}
          onSelectionCommitted={onSelectionCommitted}
          serviceDependencies={serviceDependencies}
        />
      );
    case 'settings-accounts':
      return (
        <SettingsAccountsRoute
          actions={actions}
          onSelectionCommitted={onSelectionCommitted}
          serviceDependencies={serviceDependencies}
        />
      );
    case 'settings-health-data': // Older route callers use the combined destination.
    case 'settings-privacy':
      return (
        <SettingsPermissionsAndSyncRoute
          calendarSync={calendarSync}
          ownership={actions.ownership}
        />
      );
    case 'settings-privacy-policy':
      return (
        <SettingsPrivacyRoute
          policy
          onOpenMenuAnalysis={() => actions.push('diet-menu-analysis')}
        />
      );
    case 'settings-data-sources':
      return <SettingsDataSourcesRoute />;
    case 'settings-ai-tools':
      return <SettingsAiToolsRoute />;
    case 'settings-display-mode':
      return <SettingsDisplayModeRoute />;
    case 'settings-notifications':
      return <SettingsNotificationsRoute />;
    case 'settings-memory':
      return <SettingsMemoryRoute ownership={actions.ownership} />;
    case 'settings-sync-status':
      return <SettingsSyncStatusRoute calendarSync={calendarSync} />;
    case 'settings-backup':
      return <SettingsBackupRoute />;
    default:
      return null;
  }
}
