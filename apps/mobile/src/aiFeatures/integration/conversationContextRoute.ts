import { stableJson } from './evidenceUtils';
import { coldSelectedModelIdentity } from './coldSelectedModelIdentity';
import type { SelectedAiResolution } from './provider';
import {
  remoteConversationModel,
  savedHistoryReceipt,
} from '../../providers/selection/savedSelectionRecord';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';

type ReadySelection = Extract<SelectedAiResolution, { status: 'ready' }>;

/** Remote text routes that use the app-owned summary path (planning decision
 * on #2627): ChatGPT Plan and every registered API-key text route.
 * Apple on-device and Private Cloud Compute keep their own path. */
export const usesAppOwnedConversationSummary = remoteConversationModel;

/**
 * The checkpoint identity of one route: saved selection, provider, model,
 * recipient account, remote boundary and the credential epoch. A new API key
 * or ChatGPT sign-in changes the epoch, so it never matches an older
 * checkpoint. Holds no secret: the epoch is an opaque Keychain witness.
 * Returns null when the route is not eligible or its credential is unknown.
 */
export async function conversationContextRouteKey(
  selected: ReadySelection,
  readCredential: typeof settingsConsentCredential = settingsConsentCredential,
): Promise<string | null> {
  if (!usesAppOwnedConversationSummary(selected.provider.id)) return null;
  const credential = await readCredential(selected.provider.id);
  if (!credential?.isCurrent()) return null;
  const generation = savedHistoryReceipt(selected.selection)?.generation;
  return stableJson({
    ...(generation ? { selectionGeneration: generation } : {}),
    route: coldSelectedModelIdentity(selected),
    credentialEpoch: credential.epoch,
  });
}
