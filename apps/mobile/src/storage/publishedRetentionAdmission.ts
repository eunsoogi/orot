import { AppState } from 'react-native';
import { createNativeProtectedDataWitness } from './nativeProtectedData';

export interface RetentionAdmission {
  current(): boolean;
  dispose(): void;
}

/** The native number that admitted the startup is spent at the first departure
 * or lock and never becomes valid again, although the app keeps the published
 * connection. Admit one later preparation on that connection instead, from what
 * iOS says now: protected data must be readable and the app must not be in the
 * background, the same rule that moves the native number. A loss ends the
 * admission for good; the next preparation asks again.
 *
 * Create it with the startup, not at the first request. React Native follows the
 * phase only from the first use of `AppState` and answers that first read with
 * the phase of the launch, which is often the background. */
export function publishedRetentionAdmission(owned: () => boolean) {
  const app = AppState;
  return async (): Promise<RetentionAdmission | undefined> => {
    const protection = createNativeProtectedDataWitness();
    // Without the lock signal nothing can replace the spent startup number.
    if (!protection) return undefined;
    let lost = false;
    const stop = protection.subscribeToLoss(() => {
      lost = true;
    });
    const current = () =>
      !lost &&
      owned() &&
      (app.currentState === 'active' || app.currentState === 'inactive');
    try {
      if (current() && (await protection.confirmAvailable()) && current())
        return { current, dispose: stop };
    } catch {
      // A failed native answer admits nothing.
    }
    stop();
    return undefined;
  };
}
