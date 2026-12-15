import { stableJson } from './evidenceUtils';
import { coldSelectedModelIdentity } from './coldSelectedModelIdentity';
import type { SelectedAiResolution } from './provider';
import {
  remoteConversationModel,
  savedHistoryReceipt,
} from '../../providers/selection/savedSelectionRecord';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';
import { declaredContextWindow } from '../../providers/selection/contextWindow';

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

/**
 * The selected on-device model's own window, when this choice summarizes
 * history locally (#2627): an available on-device option that declares its
 * window. Nothing leaves the device, so no recipient or credential applies.
 * Reads only option properties, never a provider id.
 */
export function onDeviceSummaryWindow(selected: ReadySelection) {
  const option = selected.option;
  if (
    selected.remoteProcessing ||
    option?.privacyBoundary !== 'on-device' ||
    option.availability.status !== 'available'
  )
    return undefined;
  return declaredContextWindow(option.contextWindowTokens).contextWindowTokens;
}

/** Checkpoint identity of an on-device route: saved choice and its history
 * generation, provider, model and the window it was summarized for. */
export function onDeviceContextRouteKey(
  selected: ReadySelection,
  contextWindowTokens: number,
) {
  const generation = savedHistoryReceipt(selected.selection)?.generation;
  return stableJson({
    ...(generation ? { selectionGeneration: generation } : {}),
    route: coldSelectedModelIdentity(selected),
    contextWindowTokens,
    nativeContextAdmission: selected.option?.nativeContextAdmission === true,
  });
}
