import { AppState } from 'react-native';

// Settings writes require explicit foreground admission, including in mounted tests.
const originalPhase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = originalPhase;
});
