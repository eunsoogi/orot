import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import type { resumeStatementMemoryAfterRead } from './resumeStatementMemoryAfterRead';
import type { SavedMemory } from './unifiedSavedMemories';

export type ReadySavedMemoryRead = {
  readonly rows: SavedMemory[];
  readonly request: number;
  readonly ownership?: NavigationRouteOwnership;
  readonly historicalDetailId: string | null | undefined;
  readonly resumeCurrentHealthSummary?: typeof resumeStatementMemoryAfterRead;
  readonly load: () => Promise<SavedMemory[]>;
  readonly isCurrent: () => boolean;
  readonly canDisplay: () => boolean;
};

/** A detail target; a row opened from a list carries its listing owner. */
export type SavedMemoryTarget =
  | 'list'
  | { readonly detailId: string | undefined; readonly owner?: () => boolean };

/** Restore the selected row's historical body only while `canRead` holds. */
export async function withHistoricalSnapshot(
  rows: SavedMemory[],
  selected: SavedMemory,
  canRead: () => boolean,
  {
    readHistoricalSavedMemory,
  }: typeof import('../storage/readHistoricalSavedMemory'),
): Promise<SavedMemory[]> {
  if (!canRead()) return rows;
  const snapshot = await readHistoricalSavedMemory(selected.id, canRead);
  if (!snapshot) return rows;
  return rows.map(row =>
    row === selected
      ? { ...row, ...snapshot, historicalSnapshot: true as const }
      : row,
  );
}
