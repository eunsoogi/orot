import { AppState, NativeModules } from 'react-native';

/** These Settings action tests start in an unlocked synthetic iOS scene. */
let previousPhase: typeof AppState.currentState;
let previousBridge: unknown;

beforeEach(() => {
  previousPhase = AppState.currentState;
  previousBridge = NativeModules.ConversationExecutionModule;
  if (!previousBridge)
    NativeModules.ConversationExecutionModule = {
      protectedDataAvailable: jest.fn(async () => true),
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    };
  if (!previousPhase || previousPhase === 'unknown')
    AppState.currentState = 'active';
});

afterEach(() => {
  NativeModules.ConversationExecutionModule = previousBridge;
  AppState.currentState = previousPhase;
});
