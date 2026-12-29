import { AppState } from 'react-native';
import { installNativeModule } from '../../../../test-support/installNativeModule';

/** The state in which a report may start: unlocked, with the app in front.
 * Returns the function that restores the earlier state. */
export function unlockedForegroundApp(): () => void {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const restore = installNativeModule('ConversationExecutionModule', {
    protectedDataAvailable: async () => true,
    encounterProtectedDataGeneration: async () =>
      'a1b2c3d4-a1b2-a1b2-a1b2-123456789abc',
    addListener() {},
    removeListeners() {},
  });
  return () => {
    restore();
    AppState.currentState = phase;
  };
}
