import { installNativeModule } from '../../../../test-support/installNativeModule';
import { DeviceEventEmitter, NativeModules } from 'react-native';

type Readiness = 'ready' | 'pending' | 'denied';

/** Exercise the same native module and event names as installed consumer code. */
export function installOverviewNativeSceneFixture({
  encounterProtectedDataGeneration,
  protectedDataAvailable,
}: {
  encounterProtectedDataGeneration?: () => Promise<unknown>;
  protectedDataAvailable?: () => Promise<boolean>;
} = {}) {
  const old = NativeModules.ConversationExecutionModule;
  let status: Readiness = 'ready';
  const window = '00000000-0000-4000-8000-000000000222';
  let lock = 1;
  let active = 1;
  const emit = (event: { kind: string; available?: boolean }) =>
    DeviceEventEmitter.emit('ConversationExecutionChanged', event);
  const removeListeners = jest.fn();
  const bridge = {
    ...old,
    ...(protectedDataAvailable && { protectedDataAvailable }),
    ...(encounterProtectedDataGeneration && {
      encounterProtectedDataGeneration,
    }),
    overviewSceneReadiness: async () => status,
    overviewChartForegroundStamp: async () =>
      status === 'ready'
        ? {
            window,
            lock: '00000000-0000-4000-8000-' + String(lock).padStart(12, '0'),
            active,
          }
        : null,
    addListener: jest.fn(),
    removeListeners,
  };
  const restoreExecution = installNativeModule(
    'ConversationExecutionModule',
    bridge,
  );
  return {
    removeListeners,
    dailyReportProbe(probe: () => Promise<unknown>) {
      bridge.dailyReportPresentationState = probe;
    },
    status(next: Readiness) {
      if (status !== 'ready' && next === 'ready') active++;
      status = next;
      if (next === 'ready') emit({ kind: 'overview-scene' });
      else if (next === 'denied') emit({ kind: 'overview-scene-retired' });
    },
    lock() {
      lock++;
      emit({ kind: 'protectedData', available: false });
    },
    unlock() {
      emit({ kind: 'protectedData', available: true });
    },
    restore() {
      restoreExecution();
    },
  };
}

/** Give a hosted suite an explicit, restorable native foreground scene. */
export function registerOverviewNativeSceneFixture(
  options?: Parameters<typeof installOverviewNativeSceneFixture>[0],
) {
  let scene: ReturnType<typeof installOverviewNativeSceneFixture>;
  beforeEach(() => {
    scene = installOverviewNativeSceneFixture(options);
  });
  afterEach(() => scene.restore());
  return () => scene;
}
