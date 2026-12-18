import {
  nativeContextTokenCounter,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';

/** The selected adapter must be the local native route with measured context
 * admission and exact callback retirement. This is capability only, not consent. */
export function supportsLocalStagedAnalysisProvider(
  provider: LanguageModelProvider,
  selectedProviderId: string,
): boolean {
  return (
    selectedProviderId === APPLE_PROVIDER_ID &&
    provider.id === selectedProviderId &&
    provider.capabilities.processing === 'on-device' &&
    provider.capabilities.structuredOutput === true &&
    provider.capabilities.toolCalling === true &&
    Boolean(nativeContextTokenCounter(provider)) &&
    typeof provider.retireToolCallback === 'function'
  );
}
