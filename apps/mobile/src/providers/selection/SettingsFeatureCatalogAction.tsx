import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import { AppSymbol } from '../../layout/AppSymbol';
import { appColors } from '../../layout/appColors';
import { providerSettingsStyles as shared } from '../../layout/providerSettingsPresentation';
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
    <FeatureCatalogRefreshButton
      provider={item.label}
      busy={catalog.refreshing}
      onRefresh={() => catalog.refresh(item.id)}
    />
  ) : null;
}

/** Independent 44pt catalogue action beside its provider label. */
export function FeatureCatalogRefreshButton({
  provider,
  busy,
  disabled,
  onRefresh,
  testID,
}: {
  readonly provider: string;
  readonly busy: boolean;
  readonly disabled?: boolean;
  readonly onRefresh: () => void | Promise<void>;
  readonly testID?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('modelSettings.refreshProviderModels', {
        provider,
      })}
      accessibilityState={{ busy, disabled: busy || disabled }}
      disabled={busy || disabled}
      onPress={onRefresh}
      style={[shared.action, styles.leading, disabled && styles.disabled]}
      testID={testID}
    >
      {busy ? (
        <ActivityIndicator size="small" color={appColors.secondary} />
      ) : (
        <AppSymbol
          name="arrow.triangle.2.circlepath"
          size={18}
          color={appColors.secondary}
        />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  leading: { alignItems: 'flex-start' },
  disabled: { opacity: 0.45 },
});
