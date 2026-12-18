import { readChatGPTConsentCredential } from '../chatGPTConsentIdentity';
import { providerSelectionStore } from './keychainSelectionStore';
import type { ProviderSelection } from './types';
import type { OnDeviceSelectionWitness } from './resolveSelectedAiProvider';
import { savedConversationModelLabel } from './knownChatGPTModelLabel';

/** Local display lookup only. It cannot read an arbitrary account's title or
 * turn cached metadata into availability, processing approval, or dispatch. */
export async function readSavedChatGPTPresentation(
  selection: ProviderSelection,
  selectionCurrent: () => boolean,
  accountCurrent: () => boolean,
  fixedName?: string,
  publishFixed?: (name: string, owner: OnDeviceSelectionWitness) => void,
): Promise<{ name: string; owner: OnDeviceSelectionWitness } | undefined> {
  const current = () => selectionCurrent() && accountCurrent();
  if (!current()) return;
  const credential = await readChatGPTConsentCredential().catch(() => null);
  if (!credential) return;
  const owner = {
    isCurrent: () => current() && credential.isCurrent(),
    subscribe: credential.subscribe,
  };
  if (!owner.isCurrent()) return;
  // A named epoch is verified before either cosmetic label can be shown.
  if (fixedName) publishFixed?.(fixedName, owner);
  const name = await providerSelectionStore
    .loadTitle(selection, credential.epoch)
    .catch(() => undefined);
  if (name && owner.isCurrent()) return { name, owner };
}

/** Publish the fixed label and saved title with independently verified ownership. */
export function publishSavedChatGPTNames(input: {
  selection: ProviderSelection;
  selectionCurrent: () => boolean;
  credentialCurrent: () => boolean;
  publish: (name: string, owner: OnDeviceSelectionWitness) => void;
}) {
  const { selection, selectionCurrent, credentialCurrent, publish } = input;
  readSavedChatGPTPresentation(
    selection,
    selectionCurrent,
    credentialCurrent,
    savedConversationModelLabel(selection.modelId),
    publish,
  )
    .then(title => {
      if (title?.owner.isCurrent()) publish(title.name, title.owner);
    })
    .catch(() => undefined);
}
