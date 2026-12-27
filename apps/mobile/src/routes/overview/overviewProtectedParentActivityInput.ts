import type { OverviewWorkoutResumption } from './overviewWorkoutResumption';
import type { StartupOverviewProtection } from './startupOverviewProtection';

export type OverviewProtectedParentActivityInput = {
  focused: boolean;
  startupProtection: StartupOverviewProtection;
  loadGeneration: { current: number };
  hasSnapshot: { current: boolean };
  activeRead: { current: AbortController | undefined };
  deferredRead: { current: number | undefined };
  retry: () => void;
  resumption: Pick<OverviewWorkoutResumption, 'pause' | 'resume'>;
};
