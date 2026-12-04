import type { RefObject } from 'react';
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

/** A selected manual history editor keeps its display through a leave prompt.
 * Actual route departure still revokes it, and callers continue to fence actions with isCurrent. */
export function observeSavedMemoryReadOwnership(
  ownership: NavigationRouteOwnership | undefined,
  canRetainManualDetail: RefObject<() => boolean>,
  close: () => void,
  refresh: () => void,
) {
  if (!ownership) return undefined;
  let ownedRead = ownership.isCurrent();
  let ownedDisplay = ownedRead || canRetainManualDetail.current();
  return ownership.subscribe(() => {
    const canRead = ownership.isCurrent();
    const retained = canRetainManualDetail.current();
    const canDisplay = canRead || retained;
    const shouldClose = ownedDisplay && !canDisplay;
    const shouldRefresh = !ownedRead && canRead && !retained;
    ownedRead = canRead;
    ownedDisplay = canDisplay;
    if (shouldClose) close();
    else if (shouldRefresh) refresh();
  });
}
