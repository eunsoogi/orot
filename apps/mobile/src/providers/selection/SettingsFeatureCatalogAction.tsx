import { AppButton } from '../../layout/AppButton';
import { t } from '../../i18n';
import { apiKeyProviders } from '../apiKey/apiKeyProviderRegistry';
import type { ApiKeyCatalogControls } from '../apiKey/useApiKeySelectionOptions';

export const connectedFeatureCatalogs = (catalog?: ApiKeyCatalogControls) =>
  apiKeyProviders
    .filter(item => {
      const state = catalog?.states?.[item.id];
      return state && state.status !== 'disconnected';
    })
    .map(item => ({ id: item.id, label: item.displayName }));

export function SettingsFeatureCatalogAction({
  catalog,
  family,
}: {
  readonly catalog?: ApiKeyCatalogControls;
  readonly family: string;
}) {
  const item = connectedFeatureCatalogs(catalog).find(
    choice => choice.id === family,
  );
  return item && catalog ? (
    <AppButton
      size="compact"
      variant="text"
      title={t('modelSettings.refreshProviderModels', { provider: item.label })}
      disabled={catalog.refreshing}
      onPress={catalog.refresh}
    />
  ) : null;
}
