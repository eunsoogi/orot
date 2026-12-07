import { apiKeyProviderDescriptor } from './apiKeyProviderRegistry';
import { apiKeyCredentialStore } from './apiKeyCredentialStore';

/** Registry lookup for the per-vendor credential mutation witness; unknown provider
 * identifiers have none, leaving their existing review behavior unchanged. */
export function apiKeyCredentialMutation(providerId: string) {
  const descriptor = apiKeyProviderDescriptor(providerId);
  return descriptor
    ? apiKeyCredentialStore(descriptor).credentialMutation
    : undefined;
}
