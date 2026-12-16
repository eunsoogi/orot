import { optionalConversationExecutionModule } from '../../ragConversation/conversationExecutionNativeModule';
import { NativeEventEmitter, Platform } from 'react-native';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
export type DailyReportScenePhase = 'suspended' | 'wake';
type Event = { readonly kind?: string; readonly available?: boolean };
type DailyScenePort = {
  readonly sample: () => Promise<unknown>;
  readonly subscribe: (listener: (event: Event | null) => void) => () => void;
};
export type ConfirmDailyReportScene = (
  signal: AbortSignal,
  current: () => boolean,
) => Promise<boolean>;

function nativeModule() {
  const module = optionalConversationExecutionModule();
  return Platform.OS === 'ios' &&
    typeof module?.dailyReportPresentationState === 'function'
    ? module
    : undefined;
}

export const supportsDailyReportSceneProof = () => Boolean(nativeModule());

export function bindDailyReportSceneAdmission(retire: () => void) {
  const module = nativeModule();
  if (!module) return undefined;
  const emitter = new NativeEventEmitter(module);
  return createDailyReportSceneAdmission(
    {
      sample: () =>
        nativeModule() === module
          ? module.dailyReportPresentationState!()
          : Promise.resolve({ status: 'denied' }),
      subscribe: listener => {
        const subscription = emitter.addListener(
          'ConversationExecutionChanged',
          listener,
        );
        return () => subscription.remove();
      },
    },
    retire,
  );
}

/** A wake can only request a fresh exact native read. It never means ready. */
export function createDailyReportSceneAdmission(
  port: DailyScenePort,
  onRetire: () => void,
) {
  let window: string | undefined;
  let locked = false;
  let closed = false;
  let suspended = false;
  let activation = 0;
  let unsubscribe = () => {};
  const pending = new Set<() => void>();
  const wakeups = new Set<() => void>();
  const phaseListeners = new Set<(phase: DailyReportScenePhase) => void>();
  const dispose = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    for (const cancel of pending) cancel();
    phaseListeners.clear();
  };
  const retire = () => {
    if (closed) return;
    dispose();
    onRetire();
  };
  unsubscribe = port.subscribe(event => {
    if (!event) return;
    if (event.kind === 'daily-report-scene-retired') {
      retire();
    } else if (
      event.kind === 'protectedData' &&
      typeof event.available === 'boolean'
    ) {
      // Lock invalidates in-flight actions. The same window and publication
      // survive, and future actions must sample the new lock generation.
      locked = !event.available;
      activation++;
      if (locked) for (const cancel of pending) cancel();
      if (!suspended || locked)
        for (const listener of phaseListeners)
          listener(locked ? 'suspended' : 'wake');
    } else if (event.kind === 'daily-report-scene-suspended') {
      suspended = true;
      activation += 1;
      for (const listener of phaseListeners) listener('suspended');
    } else if (event.kind === 'daily-report-scene') {
      suspended = false;
      activation += 1;
      if (locked) return;
      const held = [...wakeups];
      for (const listener of phaseListeners) listener('wake');
      for (const wake of held) if (wakeups.has(wake)) wake();
    }
  });
  if (closed) unsubscribe();

  const confirm: ConfirmDailyReportScene = (signal, current) => {
    if (closed || locked || signal.aborted || !current())
      return Promise.resolve(false);
    return new Promise(resolve => {
      let settled = false;
      let checking = false;
      let stale = false;
      const live = () => !closed && !settled && !signal.aborted && current();
      const finish = (ready: boolean) => {
        if (settled) return;
        settled = true;
        wakeups.delete(wake);
        pending.delete(cancel);
        signal.removeEventListener('abort', cancel);
        resolve(ready);
      };
      const cancel = () => finish(false);
      const inspect = async () => {
        if (!live()) return cancel();
        if (suspended) return;
        if (checking) {
          stale = true;
          return;
        }
        checking = true;
        try {
          do {
            stale = false;
            const epoch = activation;
            const sample = await port.sample();
            if (!live()) return cancel();
            if (suspended) return;
            if (stale || activation !== epoch) {
              stale = true;
              continue;
            }
            if (!sample || typeof sample !== 'object') return cancel();
            if ('status' in sample && sample.status === 'pending') return;
            if (
              !('status' in sample) ||
              sample.status !== 'ready' ||
              !('window' in sample) ||
              typeof sample.window !== 'string' ||
              !uuid.test(sample.window) ||
              !('lock' in sample) ||
              typeof sample.lock !== 'string' ||
              !uuid.test(sample.lock)
            )
              return cancel();
            if (window && window !== sample.window) return retire();
            window = sample.window;
            return finish(true);
          } while (stale);
        } catch {
          cancel();
        } finally {
          checking = false;
        }
      };
      const wake = () => {
        inspect().catch(cancel);
      };
      pending.add(cancel);
      wakeups.add(wake);
      signal.addEventListener('abort', cancel, { once: true });
      wake();
    });
  };
  return {
    confirm,
    dispose,
    subscribePhase(listener: (phase: DailyReportScenePhase) => void) {
      phaseListeners.add(listener);
      return () => {
        phaseListeners.delete(listener);
      };
    },
  };
}
