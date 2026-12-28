import {
  supportsStagedAnalysisCapabilities,
  type LanguageModelProvider,
  type ProviderError,
} from '@orot/model-runtime';
import { isAppleAnalysisContextNotReady } from '@orot/provider-apple';

/** The selected adapter must declare structured output, tool calling, a token
 * counter, and exact callback retirement. Capability only, never consent or location. */
export function supportsLocalStagedAnalysisProvider(
  provider: LanguageModelProvider,
  selectedProviderId: string,
): boolean {
  return (
    provider.id === selectedProviderId &&
    supportsStagedAnalysisCapabilities(provider)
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
