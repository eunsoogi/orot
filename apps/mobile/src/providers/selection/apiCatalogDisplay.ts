import { t } from '../../i18n';
import { apiKeyProviders } from '../apiKey/apiKeyProviderRegistry';
import type { ApiKeyCatalogState } from '../apiKey/apiKeySelectionOptions';
import type { ProviderSelectionOption } from './types';

type CatalogGroup = NonNullable<ProviderSelectionOption['catalogGroup']>;

/** Keep failed catalog headers refreshable even without a saved model. */
export function apiCatalogDisplayGroups(
  options: readonly ProviderSelectionOption[],
  states: Readonly<Record<string, ApiKeyCatalogState>> | undefined,
): readonly CatalogGroup[] {
  const groups = new Map<string, CatalogGroup>();
  for (const option of options) {
    const group = option.catalogGroup;
    if (group && !groups.has(group.id)) groups.set(group.id, group);
  }
  for (const provider of apiKeyProviders) {
    const state = states?.[provider.id];
    if (
      state?.status === 'failed' &&
      state.kind !== 'cancelled' &&
      !groups.has(provider.id)
    ) {
      groups.set(provider.id, { id: provider.id, title: provider.displayName });
    }
  }
  return [...groups.values()];
}

export function apiCatalogDisplayNotice(
  state: ApiKeyCatalogState | undefined,
  hasReadOnlySavedModel: boolean,
): string | undefined {
  if (state?.status === 'failed' && state.kind !== 'cancelled')
    return t(
      state.kind === 'invalid-key'
        ? 'modelSettings.apiCatalogReconnect'
        : 'modelSettings.apiCatalogFailed',
    );
  if (state?.status === 'ready' && hasReadOnlySavedModel)
    return t('modelSettings.apiCatalogSavedUnavailable');
  return undefined;
}

/** A retained choice or failed catalog is not a current connection witness. */
export function apiCatalogConnectionLabel(
  state: ApiKeyCatalogState | undefined,
  loading: boolean,
): string {
  if (state?.status === 'ready') return t('apiKeyCard.connected');
  if (
    state?.status === 'disconnected' ||
    (state?.status === 'failed' && state.kind === 'invalid-key')
  )
    return t('apiKeyCard.disconnected');
  return t(!state && loading ? 'apiKeyCard.checking' : 'apiKeyCard.readFailed');
}
