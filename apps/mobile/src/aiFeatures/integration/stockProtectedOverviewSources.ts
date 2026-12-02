import { createProtectedOverviewWorkoutHeartRateSource } from './protectedOverviewWorkoutHeartRateSource';
import type { SqlDatabase } from '@orot/storage';
import {
  readIsolatedOverview,
  isCurrentLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { createProtectedOverviewStepSource } from './protectedOverviewStepSource';
export type { createProtectedOverviewStepSource } from './protectedOverviewStepSource';

/** Older adapters may not expose native guarded Overview reads. */
export function createCurrentProtectedOverviewSources(database: SqlDatabase) {
  if (typeof readIsolatedOverview?.readSteps !== 'function') return {};
  return {
    readOverviewWorkoutHeartRateSource:
      createProtectedOverviewWorkoutHeartRateSource(
        database,
        isCurrentLocalAgentMemoryDatabase,
      ),
    ...createProtectedOverviewStepSource(
      database,
      isCurrentLocalAgentMemoryDatabase,
      readIsolatedOverview.readSteps,
      readIsolatedOverview.readStepChange,
      readIsolatedOverview.readBodyMass,
      readIsolatedOverview.readSleepEpisode,
      readIsolatedOverview.readWorkoutDuration,
      readIsolatedOverview.readHeartRate,
    ),
  };
}
