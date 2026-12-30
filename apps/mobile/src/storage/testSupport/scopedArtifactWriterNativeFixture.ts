import { AppState, NativeEventEmitter, Platform } from 'react-native';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
jest.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: jest.fn() },
  NativeEventEmitter: jest.fn(),
  NativeModules: {},
  Platform: { OS: 'ios' },
}));
const setExecution = mockNativeModulePerTest('ConversationExecutionModule');
beforeEach(() => {
  setExecution({
    protectedDataAvailable: async () => true,
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  });
  Object.assign(Platform, { OS: 'ios' });
  Object.assign(AppState, { currentState: 'active' });
  Object.assign(NativeEventEmitter.prototype, {
    addListener: () => ({ remove() {} }),
  });
});
