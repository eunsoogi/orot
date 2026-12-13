import { AppState, NativeModules, Platform } from 'react-native';

/** The same light native impact for accepted gestures; no context menu or export action. */
export function acceptedGestureFeedback(gesture: 'pull' | 'longPress') {
  if (Platform.OS !== 'ios' || AppState.currentState !== 'active') return;
  try {
    const feedback = NativeModules.RouteRefreshFeedbackModule;
    if (gesture === 'pull') feedback?.didAcceptPull?.();
    else feedback?.didAcceptLongPress?.();
  } catch {
    // Tactile feedback is optional and never changes the accepted action.
  }
}
