import { stableJson } from './evidenceUtils';
import { coldSelectedModelIdentity } from './coldSelectedModelIdentity';
import type { SelectedAiResolution } from './provider';
import { savedHistoryReceipt } from '../../providers/selection/savedSelectionRecord';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';
import { boundedSummaryWindow } from './remoteConversationBudget';

type ReadySelection = Extract<SelectedAiResolution, { status: 'ready' }>;

/**
 * The checkpoint identity of one route: saved selection, provider, model,
 * recipient account, remote boundary and the credential epoch, and the window
 * that a small model was summarized for. A new API key or ChatGPT sign-in
 * changes the epoch, so it never matches an older checkpoint. Holds no secret:
 * the epoch is an opaque Keychain witness, or a constant where no credential
 * exists. Returns null when the credential is unknown.
 */
export async function conversationContextRouteKey(
  selected: ReadySelection,
  readCredential: typeof settingsConsentCredential = settingsConsentCredential,
): Promise<string | null> {
  const credential = await readCredential(selected.provider.id);
  if (!credential?.isCurrent()) return null;
  const generation = savedHistoryReceipt(selected.selection)?.generation;
  const contextWindowTokens = boundedSummaryWindow(selected.option ?? {});
  return stableJson({
    ...(generation ? { selectionGeneration: generation } : {}),
    route: coldSelectedModelIdentity(selected),
    credentialEpoch: credential.epoch,
    ...(contextWindowTokens === undefined
      ? {}
      : {
          contextWindowTokens,
          nativeContextAdmission:
            selected.option?.nativeContextAdmission === true,
        }),
  });
}
