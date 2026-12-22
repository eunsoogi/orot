import type { LanguageModelProvider } from '@orot/model-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { appleFoundationModelsProvider } from '../../providers/apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../providers/selection/options';

/**
 * The single place that names which providers may take part in app-data writes
 * and protected local reads: saving memory from a conversation, remembering a
 * Health Summary section, generating a recording title on the device, the local
 * Daily document, meal records, previously sent JPEGs and protected local
 * conversation input.
 *
 * Saving a stored answer or generated result is not on this list. The app picks
 * and proves that original itself, so any selected tool-calling model may ask.
 *
 * These lists are planning decisions, not capabilities. A provider that declares
 * `processing: 'on-device'` still gets none of these permissions until it is added
 * here, so a new adapter cannot authorize a local write or an app-data read by
 * describing itself. Each feature keeps its other gate conditions (model id,
 * selection witness, consent, lease) exactly as before; this module replaces only
 * the provider identity comparison.
 */
const onDeviceAppDataProviderIds: ReadonlySet<string> = new Set([
  APPLE_PROVIDER_ID,
]);

/** The ChatGPT plan's native owner can prove a remote answer-memory write; its
 * provider ids carry the issued client and model after this prefix. This list is
 * used by the answer-memory owner only and is not a general list of remote
 * providers that may write app data. Adding a provider to it, or to the on-device
 * list above, is a planning decision. */
const remoteAnswerMemoryProviderPrefix = 'chatgpt-plan:';

/** Whether this provider id may use the on-device app-data paths listed above. */
export function isOnDeviceAppDataProvider(
  providerId: string | undefined,
): boolean {
  return providerId !== undefined && onDeviceAppDataProviderIds.has(providerId);
}

/** An allowlisted provider id whose resolved selection also stays on the device. */
export function isOnDeviceAppDataSelection(selected: {
  readonly provider: Pick<LanguageModelProvider, 'id'>;
  readonly remoteProcessing: boolean;
}): boolean {
  return (
    isOnDeviceAppDataProvider(selected.provider.id) &&
    !selected.remoteProcessing
  );
}

/** The local Daily document also requires the app's own on-device provider
 * instance, so a wrapper or copy with an allowlisted id cannot open it. */
export function isOnDeviceAppDataInstance(
  provider: LanguageModelProvider,
): boolean {
  return provider === appleFoundationModelsProvider;
}

/** Local analysis uses the selected instance only. This identity test grants
 * no transport: image support, attachment ownership and selection remain live. */
export function isOnDeviceAnalysisSelection(selected: {
  readonly provider: LanguageModelProvider;
  readonly modelId: string;
  readonly remoteProcessing: boolean;
}): boolean {
  return (
    selected.remoteProcessing === false &&
    selected.modelId === APPLE_FOUNDATION_MODEL_SELECTION_ID &&
    isOnDeviceAppDataSelection(selected) &&
    isOnDeviceAppDataInstance(selected.provider)
  );
}

/** Whether a remote provider's native owner may prove an answer-memory write. */
export function isRemoteAnswerMemoryProvider(providerId: string): boolean {
  return providerId.startsWith(remoteAnswerMemoryProviderPrefix);
}
