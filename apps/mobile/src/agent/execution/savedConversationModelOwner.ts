import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { settingsConsentCredential } from './settingsConsentCredential';
import { settingsConsentRecipient } from './settingsConsentRecipient';
import type { SettingsConsentIdentity } from './settingsConsentGrant';

export type SavedConversationModelOwner = {
  readonly isCurrent: () => boolean;
  readonly credentialCurrent: () => boolean;
  readonly identity: Omit<SettingsConsentIdentity, 'authorityGeneration'>;
};

/** The same proof for every model: the saved selection, recipient and credential. */
export async function readSavedConversationModelOwner(
  selected: {
    readonly providerId: string;
    readonly modelId: string;
    readonly recipient: string;
  },
  signal: AbortSignal,
): Promise<SavedConversationModelOwner | null> {
  const { providerId } = selected;
  const selectedCurrent = providerSelectionStore.liveWitness();
  const live = () => !signal.aborted && selectedCurrent?.() === true;
  if (!live()) return null;
  const selection = await providerSelectionStore.load();
  const recipient = settingsConsentRecipient(providerId);
  if (
    !live() ||
    !selection ||
    selection.providerId !== providerId ||
    selection.modelId !== selected.modelId ||
    !recipient ||
    recipient !== selected.recipient
  )
    return null;
  const credential = await settingsConsentCredential(providerId, false);
  if (!credential) return null;
  const isCurrent = () => live() && credential.isCurrent();
  return isCurrent()
    ? {
        isCurrent,
        credentialCurrent: credential.isCurrent,
        identity: {
          ...selection,
          recipient,
          credentialEpoch: credential.epoch,
        },
      }
    : null;
}
