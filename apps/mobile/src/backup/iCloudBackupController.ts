import { isClearingLocalData } from '../localDataClear/localDataClearActivity';
import {
  decideAutomaticBackup,
  pickBackupNotice,
  recordBackupNotice,
  type AutomaticBackupTrigger,
} from './iCloudBackupPolicy';
import type { ICloudBackupRunResult } from './iCloudBackupRun';
import {
  initialICloudBackupStatus,
  parseICloudBackupStatus,
  recordICloudBackupAccountState,
  recordICloudBackupPending,
  recordICloudBackupRun,
  serializeICloudBackupStatus,
  type ICloudBackupStatus,
} from './iCloudBackupStatus';
import {
  readConditions,
  type ICloudBackupController,
  type ICloudBackupControllerDependencies,
  type ICloudBackupSnapshot,
} from './iCloudBackupControllerTypes';

interface Decision {
  /** Whether nothing is left to back up: reported to iOS as success. */
  done: boolean;
  result?: ICloudBackupRunResult;
}

export type {
  ICloudBackupController,
  ICloudBackupControllerDependencies,
  ICloudBackupSchedulingNative,
  ICloudBackupSnapshot,
} from './iCloudBackupControllerTypes';

/**
 * Owns when backups run and what the status says (DESIGN.md §6.2, §6.4).
 * Status changes are kept in memory first and written in order, so the screen
 * never waits on the file.
 */
export function createICloudBackupController(
  dependencies: ICloudBackupControllerDependencies,
): ICloudBackupController {
  const { native } = dependencies;
  let snapshot: ICloudBackupSnapshot = {
    status: undefined,
    unavailableInBuild: false,
    running: false,
    pending: false,
  };
  let started: Promise<void> | undefined;
  let writes: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();

  const set = (next: Partial<ICloudBackupSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    listeners.forEach(listener => listener());
  };
  const update = (
    change: (status: ICloudBackupStatus) => ICloudBackupStatus,
  ) => {
    const status = change(snapshot.status ?? initialICloudBackupStatus);
    set({ status });
    const text = serializeICloudBackupStatus(status);
    writes = writes
      .then(() => native?.writeStatus(text))
      .catch(() => undefined);
  };
  const usable = () =>
    native !== undefined &&
    snapshot.status !== undefined &&
    !snapshot.unavailableInBuild &&
    !isClearingLocalData();

  async function refreshPending() {
    const pending = (await native?.pendingChanges()) === true;
    set({ pending });
    update(status =>
      recordICloudBackupPending(status, pending, dependencies.now()),
    );
    return pending;
  }

  async function execute(
    isAutomatic: boolean,
    options: { allowsCellularAccess: boolean; adoptAccount?: boolean },
  ) {
    set({ running: true });
    let result: ICloudBackupRunResult;
    try {
      result = await dependencies.run({
        userInitiated: !isAutomatic,
        allowsCellularAccess: options.allowsCellularAccess,
        ...(options.adoptAccount && { adoptAccount: true }),
      });
    } catch {
      // The runner reports its own failures; this covers it failing to load.
      result = { status: 'failed', code: 'failed' };
    }
    update(status =>
      recordICloudBackupRun(status, result, {
        automatic: isAutomatic,
        now: dependencies.now(),
      }),
    );
    set({
      running: false,
      pending: result.status === 'failed' ? snapshot.pending : false,
    });
    return result;
  }

  async function notify() {
    const status = snapshot.status;
    if (!status || !native) return;
    const now = dependencies.now();
    const cause = pickBackupNotice(status, now);
    if (!cause) return;
    const { title, body } = dependencies.notice(cause);
    if ((await native.postNotice(title, body)) === 'posted')
      update(current => recordBackupNotice(current, cause, now));
  }

  // Claimed before the first await so triggers that overlap (leaving, the
  // daily task and returning, all within moments) start one run, never a
  // second one whose database export would wait on the first.
  let deciding: Promise<Decision> | undefined;
  let daily: Promise<void> | undefined;

  async function automatic(trigger: AutomaticBackupTrigger) {
    await started;
    if (!usable() || snapshot.running || deciding || !native) return false;
    const decision = decideAndRun(trigger, native.conditions);
    deciding = decision;
    try {
      return (await decision).done;
    } finally {
      deciding = undefined;
    }
  }

  async function decideAndRun(
    trigger: AutomaticBackupTrigger,
    conditions: () => Promise<unknown>,
  ): Promise<Decision> {
    const pending = await refreshPending();
    const decision = decideAutomaticBackup({
      status: snapshot.status ?? initialICloudBackupStatus,
      pending,
      conditions: readConditions(await conditions()),
      trigger,
      now: dependencies.now(),
    });
    if (!decision.run) {
      update(status => ({ ...status, waiting: decision.wait }));
      return { done: !pending };
    }
    // A clear that began meanwhile leaves the next trigger to decide again.
    if (!usable()) return { done: false };
    const result = await execute(true, { allowsCellularAccess: false });
    return { done: result.status !== 'failed', result };
  }

  function dailyTask() {
    // The event and the check after subscribing can both report one task.
    daily ??= (async () => {
      let success = false;
      try {
        success = await automatic('daily');
        await notify();
      } finally {
        await native?.finishBackgroundTask(success);
        daily = undefined;
      }
    })();
    return daily;
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start() {
      started ??= (async () => {
        const availability = await dependencies.availability();
        if (availability === 'unavailableInBuild' || !native) {
          set({ unavailableInBuild: true });
          return;
        }
        set({ status: parseICloudBackupStatus(await native.readStatus()) });
        if (snapshot.status?.autoBackup) await native.scheduleBackgroundTask();
        await refreshPending();
      })().catch(() => undefined);
      return started;
    },
    async foreground() {
      await started;
      if (!usable()) return;
      const state = await dependencies.accountState();
      update(status => recordICloudBackupAccountState(status, state));
      await automatic('foreground');
    },
    async leave() {
      await started;
      if (!usable() || !native) return;
      // The window keeps the run alive for the short time iOS allows.
      const window = (await native.beginBackgroundWindow()) === true;
      try {
        await automatic('leave');
        await notify();
      } finally {
        if (window) await native.endBackgroundWindow();
      }
    },
    dailyTask,
    async resumeDailyTask() {
      if ((await native?.hasBackgroundTask()) === true) await dailyTask();
    },
    async conditions() {
      return readConditions(await native?.conditions());
    },
    async backUpNow(options) {
      await started;
      if (!usable() || snapshot.running) return undefined;
      // An automatic decision in progress either runs the backup asked for
      // or waits; only a wait leaves room for the manual run.
      const decision = await deciding?.catch(() => undefined);
      if (decision?.result) return decision.result;
      if (snapshot.running || deciding) return undefined;
      return execute(false, options);
    },
    async setAutoBackup(enabled) {
      await started;
      if (!usable()) return;
      update(status => ({
        ...status,
        autoBackup: enabled,
        ...(!enabled && { waiting: undefined }),
      }));
      if (enabled) await native?.scheduleBackgroundTask();
    },
    acknowledgeIntro() {
      if (usable()) update(status => ({ ...status, introAcknowledged: true }));
    },
  };
}
