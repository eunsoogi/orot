import { apiKeyProviders } from './apiKeyProviderRegistry';
import type { ApiKeyProviderDescriptor } from './apiKeyProviderTypes';

const names = (matches: (vendor: ApiKeyProviderDescriptor) => boolean) =>
  apiKeyProviders
    .filter(matches)
    .map(vendor => vendor.recipient)
    .join(' 또는 ');

/** Receiving services the privacy notices name, read from what each registered vendor
 * can actually receive. Notice copy holds placeholders, never a vendor name. */
export const apiKeyNoticeNames = {
  documentApis: names(vendor => vendor.wire.inlineDocuments === true),
  searchApis: names(vendor => vendor.wire.search !== undefined),
  freeTierApis: names(vendor =>
    vendor.selectionNotices.includes('apiKeyProvider.selectionFreeTier'),
  ),
  // Organization-scoped workspace discovery is an inference connection path.
  organizationApis: names(vendor => vendor.id === 'anthropic-api'),
} as const;
