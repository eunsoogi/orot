import { isLocalMedGemmaSelection } from '../medgemma/localMedGemmaSelection';
import { KeychainProviderSelectionStore } from './keychainSelectionStore';
import type { ProviderSelectionStore } from './types';

/** The existing consent writer drives this save. Only a still-owned compare
 * and swap can restore the preceding choice if this local activation fails. */
export function medGemmaSettingsSelectionTransaction(
  store: ProviderSelectionStore,
  activate: () => Promise<boolean> | undefined,
  isCurrent: () => boolean,
): ProviderSelectionStore {
  if (!(store instanceof KeychainProviderSelectionStore))
    throw new Error('Local model selection storage is unavailable');
  return {
    load: () => store.load(),
    clear: () => store.clear(),
    async save(selection) {
      if (!isLocalMedGemmaSelection(selection))
        throw new Error('Unexpected local model selection');
      const captured = store.liveWitness();
      if (!isCurrent() || !captured)
        throw new Error('Model selection was retired');
      const previous = await store.load();
      const staged = await store.replaceOwned(
        previous,
        selection,
        captured,
        isCurrent,
      );
      if (!staged) throw new Error('Model selection was replaced');
      try {
        if (!staged() || !isCurrent() || (await activate()) !== true)
          throw new Error('Prepared local model could not be selected');
      } catch (error) {
        if (staged())
          await store.replaceOwned(selection, previous, staged, () => true);
        throw error;
      }
    },
  };
}
