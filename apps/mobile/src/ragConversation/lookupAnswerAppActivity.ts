import { AppState, type AppStateStatus } from 'react-native';
import {
  registerLookupAnswerActivity,
  type LookupAnswerActivity,
} from '@orot/agent-runtime';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';

/** The app switcher (`inactive`), background and a locked device pause the
 * lookup-answer limits. An unknown startup state counts as active. */
const isActive = (state: AppStateStatus | string | null | undefined) =>
  state !== 'inactive' && state !== 'background';

export function appStateLookupAnswerActivity(): LookupAnswerActivity {
  return {
    isActive: () => isActive(AppState.currentState),
    subscribe(listener) {
      const subscription = subscribeToAppStateChanges(state =>
        listener(isActive(state)),
      );
      return () => subscription.remove();
    },
  };
}

let registered = false;

/** Registers the app state once, before the first watched answer. */
export function ensureLookupAnswerAppActivity() {
  if (registered) return;
  registered = true;
  registerLookupAnswerActivity(appStateLookupAnswerActivity());
}
