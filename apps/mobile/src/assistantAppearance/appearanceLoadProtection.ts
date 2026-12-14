import { optionalConversationExecutionModule } from '../ragConversation/conversationExecutionNativeModule';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { AppState, NativeEventEmitter, NativeModules } from 'react-native';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { isOverviewKeychainTemporarilyLocked } from '../storage/overviewKeychainReadiness';

type Witness = NonNullable<ReturnType<typeof createNativeProtectedDataWitness>>;

/** The native canonical factory refuses with this fixed text while its
 * protection epoch is closed (device locked or scene not in the foreground). */
const nativeProtectionRefusals = new Set([
  'Canonical database protection unavailable',
  'Canonical startup owner retired',
]);

function messageOf(error: unknown) {
  if (typeof error === 'string') return error;
  return error instanceof Error ? error.message : undefined;
}

/** A refusal that iOS Data Protection or the scene lifecycle produced, not a
 * statement about the stored data. */
export function isProtectionRefusal(error: unknown): boolean {
  const cause =
    error instanceof Error && 'cause' in error ? error.cause : undefined;
  return [error, cause].some(
    value =>
      isOverviewKeychainTemporarilyLocked(value) ||
      nativeProtectionRefusals.has(messageOf(value) ?? ''),
  );
}

function subscribeProtection(
  witness: Witness | null,
  onChange: (available: boolean) => void,
) {
  // Positive and negative protected-data notifications both arrive on the
  // existing execution channel; it never grants database access by itself.
  const module = optionalConversationExecutionModule();
  if (!witness || !module) return () => {};
  const subscription = new NativeEventEmitter(module).addListener(
    'ConversationExecutionChanged',
    (event: { kind?: unknown; available?: unknown } | null) => {
      if (
        event?.kind === 'protectedData' &&
        typeof event.available === 'boolean'
      )
        onChange(event.available);
    },
  );
  return () => subscription.remove();
}

/** Observes one settings load attempt. The attempt counts as interrupted when
 * it began, or ran into, a moment where the app was in the background or iOS
 * had not made protected data available. An inactive or not yet reported
 * phase alone is not an interruption: a cold launch reads before activation.
 * Only such an attempt may wait for the next protected foreground instead of showing the load failure: a failure
 * while the app was active and unlocked still reaches the recovery screen. */
export function observeAppearanceLoadProtection() {
  const witness = createNativeProtectedDataWitness();
  let interrupted = AppState.currentState === 'background';
  const initial = witness?.readAvailability().then(available => {
    if (available === false) interrupted = true;
  });
  const appState = subscribeToAppStateChanges(phase => {
    if (phase === 'background') interrupted = true;
  });
  const protection = subscribeProtection(witness, available => {
    if (!available) interrupted = true;
  });
  return {
    /** Whether the app left the foreground or iOS withheld protected data at
     * any observed point of the attempt, including when it failed. */
    async observedInterruption(): Promise<boolean> {
      await initial;
      if (AppState.currentState === 'background') interrupted = true;
      else if ((await witness?.readAvailability()) === false)
        interrupted = true;
      return interrupted;
    },
    dispose() {
      appState?.remove();
      protection();
    },
  };
}

/** Resolves once the app is active and iOS reports protected data available,
 * which is the earliest moment the native canonical opener can admit a new
 * attempt. An abort also resolves, so the caller must recheck its own
 * lifetime. No timer is involved: only lifecycle and protection events wake
 * the check. */
export function awaitProtectedForeground(signal: AbortSignal): Promise<void> {
  const witness = createNativeProtectedDataWitness();
  return new Promise(resolve => {
    let checking = false;
    let again = false;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      appState?.remove();
      protection();
      signal.removeEventListener('abort', finish);
      resolve();
    };
    // Only an explicit `false` keeps waiting. When the native module is absent
    // or its answer is unreadable (a rejection or a non-Boolean), the wait
    // falls back to the foreground alone, as without the module: the native
    // opener still enforces protection, and the provider bounds the resumed
    // read, so an unknown state can never hold the loading screen forever.
    const ready = async () =>
      AppState.currentState === 'active' &&
      (await witness?.readAvailability()) !== false &&
      // The availability read is asynchronous; the scene must still be active.
      AppState.currentState === 'active';
    const check = async () => {
      if (checking) {
        again = true;
        return;
      }
      checking = true;
      do {
        again = false;
        if (signal.aborted || (await ready())) return finish();
      } while (again && !done);
      checking = false;
    };
    // The availability read already absorbs native failures; a later wake
    // repeats the check, so a dropped check never resolves the wait early.
    const wake = () => {
      check().catch(() => undefined);
    };
    const appState = subscribeToAppStateChanges(wake);
    const protection = subscribeProtection(witness, available => {
      if (available) wake();
    });
    if (signal.aborted) return finish();
    signal.addEventListener('abort', finish, { once: true });
    wake();
  });
}
