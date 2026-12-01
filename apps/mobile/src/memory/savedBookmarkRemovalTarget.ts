import type { SavedBookmarkRemoval } from './savedBookmarkRemoval';
import type { SavedMemory } from './unifiedSavedMemories';

const bookmarkAdapters = new WeakMap<SavedMemory, SavedBookmarkRemoval>();

export function bindSavedBookmarkRemoval(
  row: SavedMemory,
  remove: SavedBookmarkRemoval | undefined,
) {
  if (remove) bookmarkAdapters.set(row, remove);
}

export function savedBookmarkRemovalAdapter(row: SavedMemory) {
  return bookmarkAdapters.get(row);
}
