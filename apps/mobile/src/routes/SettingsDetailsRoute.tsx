import { isRegistryApiKeyAccountRoute } from '../providers/apiKey/apiKeyAccountNavigation';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../providers/selection';
import type { AiFeatureServiceDependencies } from '../aiFeatures/integration/featureServices';
import type { NavigationRouteActions } from '../navigation/NavigationRouteAdapter';
import {
  SettingsAccountsRoute,
  SettingsApiAccountRoute,
} from './SettingsAccountsRoute';
import { SettingsChatGPTAccountRoute } from './SettingsChatGPTAccountRoute';
import { SettingsAiToolsRoute } from './SettingsAiToolsRoute';
import { SettingsDeleteDataRoute } from './SettingsDeleteDataRoute';
import { SettingsDataSourcesRoute } from './SettingsDataSourcesRoute';
import { SettingsDietRoute } from './SettingsDietRoute';
import { SettingsDisplayModeRoute } from './SettingsDisplayModeRoute';
import { SettingsMemoryRoute } from './SettingsMemoryRoute';
import { SettingsNotificationsRoute } from './SettingsNotificationsRoute';
import { SettingsPermissionsAndSyncRoute } from './SettingsPermissionsAndSyncRoute';
import { SettingsPrivacyConsentRoute } from './SettingsPrivacyConsentRoute';
import { SettingsPrivacyRoute } from './SettingsPrivacyRoute';
import { SettingsProviderRoute } from './SettingsProviderRoute';
import { SettingsSyncStatusRoute } from './SettingsSyncStatusRoute';
import { SettingsBackupRoute } from './SettingsBackupRoute';
import type { AppNavigationRoute } from './appNavigationRoute';
import type { CalendarAutoSyncActions } from '../calendar/useCalendarAutoSync';

interface SettingsDetailsRouteProps {
  readonly route: AppNavigationRoute;
  readonly active?: boolean;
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
  active = true,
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
          active={active}
          chatGPTServices={serviceDependencies?.selectedAi?.chatGPTServices}
          onOpen={name => actions.push(name)}
        />
      );
    case 'settings-account-chatgpt':
      return (
        <SettingsChatGPTAccountRoute
          actions={actions}
          onSelectionCommitted={onSelectionCommitted}
          serviceDependencies={serviceDependencies}
        />
      );
    case 'settings-account-openai-api':
      return (
        <SettingsApiAccountRoute
          route={route}
          active={active}
          ownership={actions.ownership}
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
    case 'settings-privacy-consent':
      return (
        <SettingsPrivacyConsentRoute
          onOpenPrivacyPolicy={() => actions.push('settings-privacy-policy')}
        />
      );
    case 'settings-privacy-policy':
      return <SettingsPrivacyRoute policy />;
    case 'settings-diet':
      return (
        <SettingsDietRoute
          onOpenModelSettings={() => actions.push('settings-provider')}
          onOpenPrivacyConsent={() => actions.push('settings-privacy-consent')}
        />
      );
    case 'settings-data-sources':
      return <SettingsDataSourcesRoute />;
    case 'settings-ai-tools':
      return <SettingsAiToolsRoute />;
    case 'settings-delete-data':
      return <SettingsDeleteDataRoute />;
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
      return isRegistryApiKeyAccountRoute(route) ? (
        <SettingsApiAccountRoute
          route={route}
          active={active}
          ownership={actions.ownership}
        />
      ) : null;
  }
}
