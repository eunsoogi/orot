import { installNativeModule } from '../../../test-support/installNativeModule';

export function installReportProtection() {
  const generation = jest
    .fn()
    .mockResolvedValue('00000000-0000-0000-0000-000000000001');
  const restoreExecution = installNativeModule('ConversationExecutionModule', {
    encounterProtectedDataGeneration: generation,
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  });
  return {
    generation,
    restore() {
      restoreExecution();
    },
  };
}
