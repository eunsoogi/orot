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
