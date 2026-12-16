import { apiKeyProviders } from './apiKeyProviderRegistry';
import type { ApiKeyProviderId } from './apiKeyProviderTypes';

type RegistryApiKeyAccountRoute = `settings-account-${ApiKeyProviderId}`;

/** Only the closed registry can contribute external API account routes. */
export function isRegistryApiKeyAccountRoute(
  name: string,
): name is RegistryApiKeyAccountRoute {
  return apiKeyProviders.some(
    provider => name === `settings-account-${provider.id}`,
  );
}

export function apiKeyAccountSymbol(id: ApiKeyProviderId) {
  return id === 'anthropic-api' ? 'sparkle' : 'sparkles';
}
