import { t } from '../../i18n';
import { resolveProviderSelection } from './providerSelection';
import { visitRecommendationRequirements } from './options';
import type { ProviderSelection, ProviderSelectionOption } from './types';
import { APPLE_PCC_PROVIDER_ID } from './privateCloudCompute';
import type { SelectedAiResolution } from './resolveSelectedAiProvider';

/** The disclosed recipient of one option. An API-key option names its own vendor
 * recipient; other options keep the established platform and ChatGPT recipients. */
export const optionRecipient = (option: ProviderSelectionOption) =>
  option.recipient ??
  (option.privacyBoundary === 'on-device'
    ? t('nextVisit.recipient.onDevice')
    : option.provider.id === APPLE_PCC_PROVIDER_ID
      ? t('provider.pcc.recipient')
      : t('nextVisit.recipient.chatgpt'));

/** Keep eligibility authoritative; only the exact native platform's optional
 * reason reaches presentation, never a different provider's result. */
export function readySelection(
  selection: ProviderSelection,
  options: readonly ProviderSelectionOption[],
  platformPresentation = false,
): SelectedAiResolution {
  const result = resolveProviderSelection(
    selection,
    options,
    visitRecommendationRequirements,
  );
  if (!result.ok)
    return {
      status: 'unavailable',
      ...(platformPresentation &&
      result.reason === 'provider-unavailable' &&
      result.message
        ? { platformMessage: result.message }
        : {}),
    };
  const selected = options.find(
    option =>
      option.provider.id === selection.providerId &&
      option.modelId === selection.modelId,
  );
  if (!selected) return { status: 'unavailable' };
  return {
    status: 'ready',
    selection,
    option: selected,
    provider: result.provider,
    modelId: selected.modelId,
    recipient: optionRecipient(selected),
    remoteProcessing: selected.privacyBoundary === 'selected-context-remote',
  };
}
