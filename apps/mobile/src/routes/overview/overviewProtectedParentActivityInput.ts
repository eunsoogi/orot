import type { StartupOverviewProtection } from './startupOverviewProtection';
import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';

export type OverviewProtectedParentActivityInput = {
  focused: boolean;
  protectedDataLocked: boolean;
  startupProtection: StartupOverviewProtection;
  loadGeneration: { current: number };
  activeRead: { current: AbortController | undefined };
  heartReceipt: { current: OverviewHeartWorkoutSnapshot | undefined };
  deferredRead: { current: number | undefined };
  retry: () => void;
  clearSnapshot: (abort?: boolean, keepWorkoutReceipt?: boolean) => void;
  retireWorkout: (keepReceipt?: boolean) => void;
  publishWorkout: (snapshot: OverviewHeartWorkoutSnapshot) => void;
  readOrdinary: (
    signal: AbortSignal,
    current: () => boolean,
  ) => Promise<boolean>;
  reportUnavailable: () => void;
  setProtectedDataLocked: (locked: boolean) => void;
};
