import { loadAppleSelectionOption } from '../../providers/selection/options';
import { loadPrivateCloudComputeOption } from '../../providers/selection/privateCloudCompute';
import type { ChatGPTSelectionServices } from '../../providers/selection/chatGPTServices';
import { loadApiKeyCatalogOptions } from '../../providers/apiKey/apiKeySelectionOptions';
import {
  createSelectedLocalMedGemmaPublicLiterature,
  type LocalMedGemmaPublicLiteraturePort,
} from '../../providers/medgemma/selectedLocalMedGemmaPublicLiterature';
import {
  createNativeSelectedLocalMedGemmaProvider,
  nativeOrdinaryToolCallsAvailable,
} from '../../providers/medgemma/nativeSelectedLocalMedGemmaProvider';
import { t } from '../../i18n';
import { resolveProviderSelection } from '../../providers/selection/providerSelection';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { visitRecommendationRequirements } from '../../providers/selection/options';
import type {
  ProviderSelection,
  ProviderSelectionOption,
  ProviderSelectionRequirements,
  ProviderSelectionStore,
} from '../../providers/selection/types';
import { APPLE_PCC_PROVIDER_ID } from '../../providers/selection/privateCloudCompute';
import type { SelectedAiResolution } from './provider';

export interface SelectedAiResolverOptions {
  readonly selectionStore?: ProviderSelectionStore;
  readonly chatGPTServices?: ChatGPTSelectionServices;
  readonly loadAppleOption?: typeof loadAppleSelectionOption;
  readonly loadPccOption?: typeof loadPrivateCloudComputeOption;
  /** Unregistered in stock. Presence never substitutes for native admission. */
  readonly localMedGemmaPublicLiterature?: LocalMedGemmaPublicLiteraturePort;
  readonly loadApiKeyOptions?: typeof loadApiKeyCatalogOptions;
  readonly localMedGemmaProvider?: typeof createNativeSelectedLocalMedGemmaProvider;
}

/** Keep eligibility authoritative; only the exact native platform's optional
 * reason reaches presentation, never a different provider's result. */
export function readySelection(
  selection: ProviderSelection,
  options: readonly ProviderSelectionOption[],
  platformPresentation = false,
  requirements: ProviderSelectionRequirements = visitRecommendationRequirements,
): SelectedAiResolution {
  const result = resolveProviderSelection(selection, options, requirements);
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
    // An API-key option names its own vendor recipient; other options keep the
    // established platform and ChatGPT recipients unchanged.
    recipient:
      selected.recipient ??
      (selected.privacyBoundary === 'on-device'
        ? t('nextVisit.recipient.onDevice')
        : selected.provider.id === APPLE_PCC_PROVIDER_ID
          ? t('provider.pcc.recipient')
          : t('nextVisit.recipient.chatgpt')),
    remoteProcessing: selected.privacyBoundary === 'selected-context-remote',
  };
}

/** Preserve feature-specific requirements on the shared saved-model route.
 * Only the current native runtime witness may expand them to support tools. */
export function resolveLocalMedGemmaSelection(
  selection: ProviderSelection,
  owner:
    Parameters<typeof createNativeSelectedLocalMedGemmaProvider>[1] | undefined,
  load: typeof createNativeSelectedLocalMedGemmaProvider = createNativeSelectedLocalMedGemmaProvider,
  conversation = false,
  toolCalling = false,
): SelectedAiResolution {
  if (!owner?.current()) return { status: 'unavailable' };
  const provider = load(selection, owner, toolCalling);
  if (!provider || !owner.current()) return { status: 'unavailable' };
  return readySelection(
    selection,
    [
      {
        provider,
        modelId: selection.modelId,
        displayName: provider.displayName,
        privacyBoundary: 'on-device',
        availability: { status: 'available' },
      },
    ],
    false,
    conversation ? { inputTypes: ['text'] } : undefined,
  );
}

/** Missing native admission never probes a different model or provider. */
export async function resolveMedGemmaConversation(
  selection: ProviderSelection,
  port: LocalMedGemmaPublicLiteraturePort | undefined,
  isSelectionCurrent?: () => boolean,
): Promise<SelectedAiResolution> {
  const provider = await createSelectedLocalMedGemmaPublicLiterature(
    selection,
    port,
    isSelectionCurrent,
  );
  if (!provider) return { status: 'unavailable' };
  return readySelection(selection, [
    {
      provider,
      modelId: selection.modelId,
      displayName: provider.displayName,
      privacyBoundary: 'on-device',
      availability: { status: 'available' },
    },
  ]);
}

/** Resolve the ordinary model through the shared saved choice and owning
 * Keychain witness. The opt-in historical port is not the normal model path. */
export async function resolveSavedMedGemma(
  selection: ProviderSelection,
  options: SelectedAiResolverOptions,
  selectionCurrent: (() => boolean) | null | undefined,
  display: boolean,
  conversation: boolean,
): Promise<SelectedAiResolution> {
  if (!display && conversation && options.localMedGemmaPublicLiterature)
    return resolveMedGemmaConversation(
      selection,
      options.localMedGemmaPublicLiterature,
      selectionCurrent ?? undefined,
    );
  const owner = selectionCurrent && {
    current: selectionCurrent,
    subscribe: (listener: () => void) =>
      providerSelectionStore.subscribeChanges(listener),
  };
  const ordinaryTools =
    owner && !display && owner.current()
      ? await nativeOrdinaryToolCallsAvailable()
      : false;
  const ready = resolveLocalMedGemmaSelection(
    selection,
    owner || undefined,
    options.localMedGemmaProvider,
    conversation || display,
    ordinaryTools,
  );
  if (ready.status !== 'ready') return ready;
  if (!owner?.current()) return { status: 'unavailable' };
  return {
    ...ready,
    onDeviceSelectionWitness: {
      isCurrent: owner.current,
      subscribe: owner.subscribe,
    },
  };
}
