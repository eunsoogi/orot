import { readChatGPTConsentCredential } from '../../providers/chatGPTConsentIdentity';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import type { ProviderSelection } from '../../providers/selection/types';
import type { OnDeviceSelectionWitness } from './provider';
import { savedChatGPTModelLabel } from './savedChatGPTModelLabel';

/** Local display lookup only. It cannot read an arbitrary account's title or
 * turn cached metadata into availability, processing approval, or dispatch. */
export async function readSavedChatGPTPresentation(
  selection: ProviderSelection,
  selectionCurrent: () => boolean,
  accountCurrent: () => boolean,
  fixedName?: string,
): Promise<{ name: string; owner: OnDeviceSelectionWitness } | undefined> {
  const current = () => selectionCurrent() && accountCurrent();
  if (!current()) return;
  const credential = await readChatGPTConsentCredential().catch(() => null);
  const stored =
    current() && credential?.isCurrent()
      ? await providerSelectionStore
          .loadTitle(selection, credential.epoch)
          .catch(() => undefined)
      : undefined;
  if (!current()) return;
  const name = stored ?? fixedName;
  if (name && credential?.isCurrent())
    return {
      name,
      owner: {
        isCurrent: credential.isCurrent,
        subscribe: credential.subscribe,
      },
    };
}

/** Publish the fixed label, then the saved title once. An app return never
 * rereads it; only a credential or selection change retires the label. */
export function publishSavedChatGPTNames(input: {
  selection: ProviderSelection;
  selectionCurrent: () => boolean;
  credentialCurrent: () => boolean;
  subscribeCredential: OnDeviceSelectionWitness['subscribe'];
  publish: (name: string, owner: OnDeviceSelectionWitness) => void;
}) {
  const {
    selection,
    selectionCurrent,
    credentialCurrent,
    subscribeCredential,
    publish,
  } = input;
  const fixed = savedChatGPTModelLabel(selection.modelId);
  if (fixed)
    publish(fixed, {
      isCurrent: credentialCurrent,
      subscribe: subscribeCredential,
    });
  // Cosmetic Keychain reads must never delay the independent readiness check.
  readSavedChatGPTPresentation(selection, selectionCurrent, credentialCurrent)
    .then(title => {
      if (title && selectionCurrent() && credentialCurrent())
        publish(title.name, title.owner);
    })
    .catch(() => undefined);
}
