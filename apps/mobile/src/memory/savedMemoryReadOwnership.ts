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

/** Ask for a new review of the selected memory unless this device still holds the
 * proof of the old one. A failed check hides no text: it only adds the request.
 * The memory can go while the check runs, so an unproven one is read again. */
export async function withReviewRequest(
  rows: SavedMemory[],
  selected: SavedMemory,
  canRead: () => boolean,
  {
    readHistoricalSavedMemory,
  }: typeof import('../storage/readHistoricalSavedMemory'),
  readAgain: () => Promise<SavedMemory[]>,
): Promise<SavedMemory[]> {
  if (!canRead()) return rows;
  const proven = await readHistoricalSavedMemory(selected.id, canRead).catch(
    () => null,
  );
  if (proven || !canRead()) return rows;
  return (await readAgain()).map(row =>
    row.id === selected.id && 'unavailableReason' in row
      ? { ...row, reviewAgain: true as const }
      : row,
  );
}

type ReadIdentity = Pick<
  ReadySavedMemoryRead,
  'load' | 'ownership' | 'historicalDetailId'
>;
export type SavedMemoryReadIdentity = ReadIdentity;

/** A route that is only covered or left still owns what it shows and reads. */
export const retainsRouteData = (ownership?: NavigationRouteOwnership) =>
  (ownership?.isRetained?.() ??
    ownership?.isRouteActive?.() ??
    ownership?.isCurrent()) !== false;

/** A later route or selected detail must not adopt a pending or settled read. */
export function matchesSavedMemoryRead(
  read: ReadIdentity | null,
  load: ReadIdentity['load'],
  ownership: ReadIdentity['ownership'],
  historicalDetailId: ReadIdentity['historicalDetailId'],
) {
  return (
    read?.load === load &&
    read.ownership === ownership &&
    read.historicalDetailId === historicalDetailId
  );
}

/** Keep retained content and an unsettled read-only request tied to the same view. */
export function presentSavedMemoryRead({
  loadedSnapshot,
  readOnlyRequest,
  identity: { load, ownership, historicalDetailId },
  state,
  enabled,
  canAct,
}: {
  loadedSnapshot: ReadySavedMemoryRead | null;
  readOnlyRequest: SavedMemoryReadIdentity | null;
  identity: SavedMemoryReadIdentity;
  state: 'idle' | 'loading' | 'ready' | 'failed' | 'invalidated';
  enabled: boolean;
  canAct: () => boolean;
}) {
  const readyRead =
    matchesSavedMemoryRead(
      loadedSnapshot,
      load,
      ownership,
      historicalDetailId,
    ) && loadedSnapshot?.canDisplay()
      ? loadedSnapshot
      : null;
  return {
    rows: readyRead?.rows ?? [],
    state: state === 'ready' && !readyRead ? ('idle' as const) : state,
    readOnlyRefreshing:
      state === 'loading' &&
      enabled &&
      matchesSavedMemoryRead(
        readOnlyRequest,
        load,
        ownership,
        historicalDetailId,
      ) &&
      canAct(),
    blocked: !enabled,
    readyRead,
  };
}
