import type { LanguageModelCapabilities } from './contracts';

/** Where a provider processes request content: on this device or at a remote recipient. */
export type ProviderProcessingLocation = 'on-device' | 'remote';

/** Processing boundary only; omitted means remote. It grants no data access. */
export interface ProcessingDeclaration {
  readonly processing?: ProviderProcessingLocation;
}

/**
 * Reads the processing location an adapter declares. An adapter that declares
 * none is remote. The location only describes the processing boundary: it never
 * grants app-data reads, local writes, a recipient, an account or consent. Those
 * stay with each feature's own policy.
 */
export function providerProcessingLocation(
  capabilities: Pick<LanguageModelCapabilities, 'processing'>,
): ProviderProcessingLocation {
  return capabilities.processing === 'on-device' ? 'on-device' : 'remote';
}
