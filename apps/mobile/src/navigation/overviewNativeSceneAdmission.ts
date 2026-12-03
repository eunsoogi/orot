import {
  AppState,
  NativeEventEmitter,
  NativeModules,
  Platform,
} from 'react-native';

type Readiness = 'ready' | 'pending' | 'denied';
type Observer = (event: 'changed' | 'retired') => void;
export type OverviewScenePort = {
  read(): Promise<unknown>;
  subscribe(observer: Observer): () => void;
};

/** A wake is not authority. Re-read the live native scene on every wake. */
export function waitForOverviewScene(
  port: OverviewScenePort,
  signal: AbortSignal,
  ownerCurrent: () => boolean,
  isActive: () => boolean,
  watchApp: (callback: () => void) => () => void,
): Promise<boolean> {
  return new Promise(resolve => {
    let finished = false;
    let reading = false;
    let readAgain = false;
    let unsubscribe: (() => void) | undefined;
    let unwatch: (() => void) | undefined;
    const current = () => !signal.aborted && isActive() && ownerCurrent();
    const cleanup = () => {
      const off = unsubscribe;
      const offApp = unwatch;
      unsubscribe = undefined;
      unwatch = undefined;
      signal.removeEventListener('abort', cancel);
      off?.();
      offApp?.();
    };
    const finish = (ready: boolean) => {
      if (finished) return;
      finished = true;
      cleanup();
      resolve(ready && current());
    };
    const cancel = () => finish(false);
    const inspect = () => {
      if (finished) return;
      if (!current()) return cancel();
      if (reading) {
        readAgain = true;
        return;
      }
      reading = true;
      Promise.resolve()
        .then(() => (current() ? port.read() : 'denied'))
        .then((state: unknown) => {
          if (finished) return;
          reading = false;
          const readiness: Readiness =
            state === 'ready' || state === 'pending' ? state : 'denied';
          if (!current() || readiness === 'denied') cancel();
          else if (readAgain) {
            readAgain = false;
            inspect();
          } else if (readiness === 'ready') finish(true);
        }, cancel);
    };
    if (!current()) return cancel();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      unwatch = watchApp(inspect);
      unsubscribe = port.subscribe(event => {
        if (event === 'retired') cancel();
        else inspect();
      });
    } catch {
      cancel();
    }
    if (finished) cleanup();
    else inspect();
  });
}

type NativeSceneModule = {
  overviewSceneReadiness?(): Promise<string>;
  overviewChartForegroundStamp?(): Promise<unknown>;
  addListener(event: string): void;
  removeListeners(count: number): void;
};

export function waitForOverviewNativeScene(
  signal: AbortSignal,
  ownerCurrent: () => boolean,
) {
  const native = NativeModules.ConversationExecutionModule as
    NativeSceneModule | undefined;
  if (Platform.OS !== 'ios' || !native?.overviewSceneReadiness)
    return Promise.resolve(false);
  const read = () => native.overviewSceneReadiness!();
  return waitForOverviewScene(
    {
      read,
      subscribe(observer) {
        const listener = new NativeEventEmitter(native).addListener(
          'ConversationExecutionChanged',
          (event: { kind?: string; available?: boolean } | null) => {
            if (!event || typeof event !== 'object') return;
            if (event.kind === 'overview-scene') observer('changed');
            else if (
              event.kind === 'overview-scene-retired' ||
              (event.kind === 'protectedData' && event.available === false)
            )
              observer('retired');
          },
        );
        return () => listener.remove();
      },
    },
    signal,
    ownerCurrent,
    () => AppState.currentState === 'active',
    callback => {
      const listener = AppState.addEventListener('change', callback);
      return () => listener.remove();
    },
  );
}

export type OverviewNativeSceneIdentity = Readonly<{
  window: string;
  lock: string;
  active: number;
}>;

/** Native owns both identities on the same main-queue read. */
export async function readOverviewNativeSceneIdentity(): Promise<
  OverviewNativeSceneIdentity | undefined
> {
  const native = NativeModules.ConversationExecutionModule as
    NativeSceneModule | undefined;
  if (Platform.OS !== 'ios' || !native?.overviewChartForegroundStamp)
    return undefined;
  try {
    const value = await native.overviewChartForegroundStamp();
    if (typeof value !== 'object' || value === null) return undefined;
    const stamp = value as Partial<OverviewNativeSceneIdentity>;
    const valid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
    if (
      typeof stamp.window !== 'string' ||
      typeof stamp.lock !== 'string' ||
      !valid.test(stamp.window) ||
      !valid.test(stamp.lock) ||
      typeof stamp.active !== 'number' ||
      !Number.isSafeInteger(stamp.active) ||
      stamp.active < 1 ||
      stamp.active > 0xffffffff
    )
      return undefined;
    return { window: stamp.window, lock: stamp.lock, active: stamp.active };
  } catch {
    return undefined;
  }
}
