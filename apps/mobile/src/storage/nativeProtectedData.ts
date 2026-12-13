import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import {
  AppState,
  NativeEventEmitter,
  NativeModules,
  Platform,
} from 'react-native';

type NativeProtectedData = {
  protectedDataAvailable(): Promise<boolean>;
  addListener(event: string): void;
  removeListeners(count: number): void;
};

/** React Native can mount the first screen before its asynchronous AppState
 * snapshot arrives. A missing startup phase is not a denied read, and the
 * notification only wakes the caller: it never grants protected-data access. */
export function awaitInitialProtectedForeground(signal: AbortSignal) {
  const phase = AppState.currentState;
  if (signal.aborted || phase === 'active' || (phase && phase !== 'unknown'))
    return Promise.resolve(!signal.aborted && phase === 'active');

  return new Promise<boolean>(resolve => {
    let settled = false;
    let subscription: ReturnType<typeof subscribeToAppStateChanges> | undefined;
    const finish = (active: boolean) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      subscription?.remove();
      resolve(active);
    };
    const abort = () => finish(false);
    const inspect = () => {
      const current = AppState.currentState;
      if (signal.aborted) abort();
      else if (current && current !== 'unknown') finish(current === 'active');
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      subscription = subscribeToAppStateChanges(inspect);
      if (settled) subscription.remove();
      else inspect();
    } catch {
      abort();
    }
  });
}

/** Expose only the existing iOS protected-data signal to storage. This bridge
 * does not grant database access or allow Conversation execution requests. */
export function createNativeProtectedDataWitness() {
  const module = NativeModules.ConversationExecutionModule as
    NativeProtectedData | undefined;
  if (Platform.OS !== 'ios' || !module) return null;
  const emitter = new NativeEventEmitter(module);

  const readAvailability = async (): Promise<boolean | null> => {
    try {
      const value = await module.protectedDataAvailable();
      return typeof value === 'boolean' ? value : null;
    } catch {
      return null;
    }
  };
  return {
    isForeground: () => AppState.currentState === 'active',
    readAvailability,
    async confirmAvailable() {
      return (await readAvailability()) === true;
    },
    // A positive event may wake a caller to create a new epoch; it never
    // re-admits a stopped read or grants protected-data access.
    subscribeToLoss(
      onLoss: () => void,
      foregroundOnly = true,
      onAvailable?: () => void,
    ) {
      const protection = emitter.addListener(
        'ConversationExecutionChanged',
        (event: { kind?: unknown; available?: unknown } | null) => {
          if (
            event &&
            typeof event === 'object' &&
            event.kind === 'protectedData'
          ) {
            if (event.available === false) onLoss();
            else if (event.available === true) onAvailable?.();
          }
        },
      );
      const phase = foregroundOnly
        ? subscribeToAppStateChanges(value => {
            if (value !== 'active') onLoss();
          })
        : undefined;
      return () => {
        protection.remove();
        phase?.remove();
      };
    },
  };
}
