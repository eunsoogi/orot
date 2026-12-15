import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { AppState, NativeModules } from 'react-native';

/** These Settings action tests start in an unlocked synthetic iOS scene. */
let previousPhase: typeof AppState.currentState;
const setExecution = mockNativeModulePerTest('ConversationExecutionModule');

beforeEach(() => {
  previousPhase = AppState.currentState;
  if (!NativeModules.ConversationExecutionModule)
    setExecution({
      protectedDataAvailable: jest.fn(async () => true),
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    });
  AppState.currentState = 'active';
});

afterEach(() => {
  AppState.currentState = previousPhase;
});
