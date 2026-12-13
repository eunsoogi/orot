import { NativeModules } from 'react-native';

export function installReportProtection() {
  const bridge = NativeModules.ConversationExecutionModule;
  const generation = jest
    .fn()
    .mockResolvedValue('00000000-0000-0000-0000-000000000001');
  NativeModules.ConversationExecutionModule = {
    encounterProtectedDataGeneration: generation,
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
  return {
    generation,
    restore() {
      NativeModules.ConversationExecutionModule = bridge;
    },
  };
}
