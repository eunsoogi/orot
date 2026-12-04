import type { StartupOverviewProtection } from './startupOverviewProtection';
import type { OverviewInterruptedWorkout } from './overviewInterruptedWorkout';

export type OverviewProtectedParentActivityInput = {
  focused: boolean;
  protectedDataLocked: boolean;
  startupProtection: StartupOverviewProtection;
  loadGeneration: { current: number };
  hasSnapshot: { current: boolean };
  activeRead: { current: AbortController | undefined };
  interruptedWorkout: { current: OverviewInterruptedWorkout | undefined };
  deferredRead: { current: number | undefined };
  retry: () => void;
  clearSnapshot: (abort?: boolean, keepWorkoutReceipt?: boolean) => void;
  setProtectedDataLocked: (locked: boolean) => void;
};
