import { useApiKeyRouteActions } from './useApiKeyRouteActions';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { AnthropicReportedUsagePanel } from './AnthropicReportedUsagePanel';
import { useMemo } from 'react';
import { ProviderUsageSection } from '../ProviderUsageSection';
import type { ApiHttpTransport } from './apiKeyProviderTypes';
import type { ApiKeyCredentialStore } from './apiKeyCredentialStore';
import { ApiKeyAccountCard } from './ApiKeyAccountCard';
import { apiKeyCardProvider } from './apiKeyCardProvider';
import { useApiKeyAccount } from './useApiKeyAccount';

/** Registry vendors: the card description is derived from the routing descriptor
 * and the key is verified against the vendor before it is stored. */
export function RegistryApiKeyAccountCard({
  store,
  transport,
  hideHeading,
  active = true,
  ownership,
}: {
  readonly store: ApiKeyCredentialStore;
  readonly transport?: ApiHttpTransport;
  readonly hideHeading?: boolean;
  readonly active?: boolean;
  readonly ownership?: NavigationRouteOwnership;
}) {
  const provider = useMemo(
    () => apiKeyCardProvider(store.descriptor),
    [store.descriptor],
  );
  const routeActions = useApiKeyRouteActions(active, ownership);
  const account = useApiKeyAccount(store, transport, routeActions);
  return (
    <ApiKeyAccountCard
      provider={provider}
      account={account}
      hideHeading={hideHeading}
      connectedDetails={
        hideHeading ? (
          <ProviderUsageSection
            provider={store.descriptor.id}
            reportedUsage={
              store.descriptor.id === 'anthropic-api' ? (
                <AnthropicReportedUsagePanel
                  store={store}
                  transport={transport}
                  routeActions={routeActions}
                  accountAction={account}
                />
              ) : undefined
            }
          />
        ) : undefined
      }
    />
  );
}
