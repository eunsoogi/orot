import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState, NativeEventEmitter, NativeModules } from 'react-native';
import { t } from '../i18n';
import {
  readICloudBackupAccountState,
  readICloudBackupAvailability,
} from './iCloudBackupAvailability';
import {
  createICloudBackupController,
  type ICloudBackupController,
  type ICloudBackupSchedulingNative,
  type ICloudBackupSnapshot,
} from './iCloudBackupController';
import type { ICloudBackupNoticeCause } from './iCloudBackupStatus';

type ICloudBackupEventModule = ICloudBackupSchedulingNative & {
  addListener(eventType: string): void;
  removeListeners(count: number): void;
};

const nativeModule = () =>
  NativeModules.ICloudBackupModule as ICloudBackupEventModule | undefined;

/** Notice copy: never health data or record content (design §1-A). */
export function iCloudBackupNoticeCopy(cause: ICloudBackupNoticeCause) {
  return cause === 'staleChanges'
    ? {
        title: t('backup.notice.staleTitle'),
        body: t('backup.notice.staleChanges'),
      }
    : {
        title: t('backup.notice.stoppedTitle'),
        body: t(`backup.notice.${cause}`),
      };
}

let shared: ICloudBackupController | undefined;

/** The app's one backup controller. */
export function iCloudBackupController(): ICloudBackupController {
  shared ??= createICloudBackupController({
    native: nativeModule(),
    availability: () => readICloudBackupAvailability(),
    accountState: () => readICloudBackupAccountState(),
    // Loaded on first run: the runner opens the database file, which
    // startup does not need.
    run: async options =>
      (await import('./iCloudBackupRun')).runICloudBackup(options),
    notice: iCloudBackupNoticeCopy,
    now: Date.now,
  });
  return shared;
}

/** The backup state for screens; the controller runs without them. */
export function useICloudBackupSnapshot(): ICloudBackupSnapshot {
  const controller = iCloudBackupController();
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot);
}

/**
 * Starts automatic backups once the app's runtime and database are active:
 * on leaving the app, on return to the foreground, and when iOS runs the
 * daily task. The task's start event reaches only a listener that exists, and
 * a launch by the task starts it before JavaScript listens, so after
 * subscribing the hook asks native code for a task that is still waiting.
 */
export function useICloudBackup(active: boolean): void {
  const controller = iCloudBackupController();
  useEffect(() => {
    if (!active) return;
    controller.start().catch(() => undefined);
    let previous = AppState.currentState;
    const appState = subscribeToAppStateChanges(next => {
      if (next === 'active' && previous !== 'active')
        controller.foreground().catch(() => undefined);
      if (next === 'background' && previous !== 'background')
        controller.leave().catch(() => undefined);
      previous = next;
    });
    const module = nativeModule();
    const task = module
      ? new NativeEventEmitter(module).addListener(
          'backgroundTask',
          (event: unknown) => {
            if (event === 'started')
              controller.dailyTask().catch(() => undefined);
          },
        )
      : undefined;
    controller.resumeDailyTask().catch(() => undefined);
    return () => {
      appState.remove();
      task?.remove();
    };
  }, [active, controller]);
}
