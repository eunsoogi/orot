import {
  nativeContextTokenCounter,
  type LanguageModelProvider,
  type ProviderError,
} from '@orot/model-runtime';
import {
  APPLE_PROVIDER_ID,
  isAppleAnalysisContextNotReady,
} from '@orot/provider-apple';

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

/** A closed terminal signal from the local native analysis provider, not a
 * generic provider error and never authorization to retry or send evidence. */
export function classifyLocalStagedAnalysisFailure(
  error: ProviderError,
): 'context-not-ready' | undefined {
  return isAppleAnalysisContextNotReady(error)
    ? 'context-not-ready'
    : undefined;
}
