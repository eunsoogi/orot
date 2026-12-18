import { apiKeyProviderDescriptor } from './apiKeyProviderRegistry';
import { createApiKeyLanguageModelProvider } from './apiKeyLanguageModelProvider';
import type { ApiKeyCatalogState } from './apiKeySelectionOptions';
import type { ProviderSelectionOption } from '../selection/types';

/** A display-only row for a saved registry choice whose catalog has not loaded (still
 * loading, offline or failed), so its section and selection mark stay visible. It holds
 * no key and is never selectable. A vendor known to be disconnected gets no row. */
export function savedApiKeySelectionOption(
  saved: { readonly providerId: string; readonly modelId: string } | null,
  states: Readonly<Record<string, ApiKeyCatalogState>> | undefined,
): ProviderSelectionOption | undefined {
  const descriptor = saved
    ? apiKeyProviderDescriptor(saved.providerId)
    : undefined;
  if (!saved || !descriptor) return undefined;
  if (states?.[descriptor.id]?.status === 'disconnected') return undefined;
  return {
    provider: createApiKeyLanguageModelProvider({
      descriptor,
      modelId: saved.modelId,
      modelDisplayName: saved.modelId,
      requestKey: async () => null,
    }),
    modelId: saved.modelId,
    displayName: saved.modelId,
    privacyBoundary: 'selected-context-remote',
    availability: { status: 'unavailable', message: '' },
    recipient: descriptor.recipient,
    billingEntity: descriptor.billingEntity,
    catalogGroup: { id: descriptor.id, title: descriptor.displayName },
  };
}
