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
}: {
  readonly store: ApiKeyCredentialStore;
  readonly transport?: ApiHttpTransport;
  readonly hideHeading?: boolean;
}) {
  const provider = useMemo(
    () => apiKeyCardProvider(store.descriptor),
    [store.descriptor],
  );
  const account = useApiKeyAccount(store, transport);
  return (
    <ApiKeyAccountCard
      provider={provider}
      account={account}
      hideHeading={hideHeading}
      connectedDetails={
        hideHeading ? (
          <ProviderUsageSection provider={store.descriptor.id} />
        ) : undefined
      }
    />
  );
}
