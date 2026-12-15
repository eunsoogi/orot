import type { SqlDatabase } from '@orot/storage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { installNativeModule } from '../../../../test-support/installNativeModule';

/** Overview evidence binds a synthetic SHA-256 receipt to a live generation.
 * Keep the generation callback lazy so a test may retire it mid-read. */
export function installOverviewMetricBridges(generation: () => string) {
  const restoreExecution = installNativeModule('ConversationExecutionModule', {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    encounterProtectedDataGeneration: async () => generation(),
  });
  try {
    const restoreFingerprint = installNativeModule('OrotConsentFingerprint', {
      sha256: async (value: string) =>
        require('node:crypto').createHash('sha256').update(value).digest('hex'),
    });
    return () => {
      restoreFingerprint();
      restoreExecution();
    };
  } catch (error) {
    restoreExecution();
    throw error;
  }
}

/** Keep the chart clock, generation witness and real database alive for the
 * same comparison, including late reads during a time-window change. */
export async function withOverviewMetrics(
  now: Date,
  generation: () => string,
  run: (database: SqlDatabase) => Promise<void>,
) {
  jest.useFakeTimers({
    now,
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  try {
    const restore = installOverviewMetricBridges(generation);
    try {
      await withMigratedDatabase(({ database }) => run(database));
    } finally {
      restore();
    }
  } finally {
    jest.useRealTimers();
  }
}
