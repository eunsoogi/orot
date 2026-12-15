import { analysisContextWindow } from '@orot/agent-runtime';
import { providerProcessingLocation } from '@orot/model-runtime';
import type { ProviderSelectionOption } from './types';

/** Prompt sizing only. A bounded local window never allows a tool or a read. */
export function localAnalysisWindow(option: ProviderSelectionOption) {
  const { capabilities } = option.provider;
  if (
    option.privacyBoundary !== 'on-device' ||
    providerProcessingLocation(capabilities) !== 'on-device'
  )
    return;
  return analysisContextWindow(
    capabilities.contextWindowTokens,
    option.contextWindowTokens,
  );
}
