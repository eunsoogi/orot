import { useLayoutEffect, useRef } from 'react';
import { savedMemoryDatabaseOwner } from './savedMemoryReturn';
import type { ReadySavedMemoryRead } from './savedMemoryReadOwnership';
import { isHistoryMemory, type SavedMemory } from './unifiedSavedMemories';

type Presentation = {
  read: ReadySavedMemoryRead;
  row: SavedMemory;
  selectedOwner: (() => boolean) | undefined;
  databaseOwner: (() => boolean) | undefined;
  key: number;
};

/** The mounted body follows the same admitted presentation, not the action
 * request counter. A new read still supplies all current action/read guards. */
export function useSavedMemoryPresentationKey(
  read: ReadySavedMemoryRead | null,
  row: SavedMemory | undefined,
  selectedOwner: (() => boolean) | undefined,
) {
  const committed = useRef<Presentation | null>(null);
  const previous = committed.current;
  const databaseOwner = read && savedMemoryDatabaseOwner(read.rows);
  const sameRead =
    previous?.read === read &&
    previous?.row === row &&
    previous.selectedOwner === selectedOwner;
  const samePresentation =
    previous &&
    read &&
    row &&
    // A bookmark catalog carries identity only, not a current original body.
    // A complete current original projection can keep its mounted lineage.
    isHistoryMemory(previous.row) &&
    isHistoryMemory(row) &&
    previous.read.ownership === read.ownership &&
    previous.read.load === read.load &&
    previous.read.historicalDetailId === read.historicalDetailId &&
    previous.selectedOwner === selectedOwner &&
    previous.databaseOwner?.() === true &&
    databaseOwner?.() === true &&
    JSON.stringify(previous.row) === JSON.stringify(row);
  const key =
    previous && (sameRead || samePresentation)
      ? previous.key
      : (previous?.key ?? 0) + 1;
  useLayoutEffect(() => {
    committed.current =
      read && row
        ? {
            read,
            row,
            selectedOwner,
            databaseOwner: databaseOwner || undefined,
            key,
          }
        : null;
  }, [read, row, selectedOwner, databaseOwner, key]);
  return key;
}
