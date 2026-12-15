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
