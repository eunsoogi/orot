import { t } from '../../i18n';
import type { ProviderErrorCode } from '@orot/model-runtime';
import type { SelectedAiResolution } from '../../providers/selection/resolveSelectedAiProvider';

// Keep the feature API stable. Account, catalog and saved-pair validation belong
// to the selection layer; callers only decide how to handle an unavailable choice.
export { resolveSelectedAiProvider } from '../../providers/selection/resolveSelectedAiProvider';
export type {
  ConversationModelDisplayObserver,
  OnDeviceSelectionWitness,
  ResolveConversationModelDisplay,
  SavedPlatformChoice,
  SelectedAiResolution,
  SelectedAiResolverOptions,
} from '../../providers/selection/resolveSelectedAiProvider';

/** Lets the flow move to explicit provider selection without weakening a failed resolution. */
export class AiProviderSelectionError extends Error {
  constructor(
    readonly status:
      'selection-required' | 'unavailable' | 'apple-model-not-ready',
    readonly providerErrorCode?: ProviderErrorCode,
  ) {
    super(
      status === 'selection-required'
        ? t('nextVisit.selection.required')
        : status === 'apple-model-not-ready'
          ? t('provider.apple.modelNotReady')
          : t('nextVisit.selection.unavailable'),
    );
    this.name = 'AiProviderSelectionError';
  }
}

export function requireSelectedAi(
  result: SelectedAiResolution,
): Extract<SelectedAiResolution, { status: 'ready' }> {
  if (result.status !== 'ready')
    throw new AiProviderSelectionError(
      result.status === 'unavailable' &&
        result.reason === 'apple-model-not-ready'
        ? result.reason
        : result.status,
      result.status === 'unavailable' ? result.providerErrorCode : undefined,
    );
  return result;
}
