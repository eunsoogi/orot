import type { ICloudBackupAvailability } from './iCloudBackupAvailability';
import {
  decideAutomaticBackup,
  pickBackupNotice,
  recordBackupNotice,
  type AutomaticBackupTrigger,
  type ICloudBackupConditions,
} from './iCloudBackupPolicy';
import type {
  ICloudBackupRunOptions,
  ICloudBackupRunResult,
} from './iCloudBackupRun';
import {
  initialICloudBackupStatus,
  parseICloudBackupStatus,
  recordICloudBackupAccountState,
  recordICloudBackupPending,
  recordICloudBackupRun,
  serializeICloudBackupStatus,
  type ICloudBackupNoticeCause,
  type ICloudBackupStatus,
} from './iCloudBackupStatus';

/** Native scheduling and status methods; none of them rejects. */
export interface ICloudBackupSchedulingNative {
  readStatus(): Promise<unknown>;
  writeStatus(text: string): Promise<unknown>;
  conditions(): Promise<unknown>;
  pendingChanges(): Promise<unknown>;
  scheduleBackgroundTask(): Promise<unknown>;
  finishBackgroundTask(success: boolean): Promise<unknown>;
  beginBackgroundWindow(): Promise<unknown>;
  endBackgroundWindow(): Promise<unknown>;
  postNotice(title: string, body: string): Promise<unknown>;
}

export interface ICloudBackupControllerDependencies {
  native: ICloudBackupSchedulingNative | undefined;
  availability: () => Promise<ICloudBackupAvailability>;
  accountState: () => Promise<ICloudBackupAvailability>;
  run: (options: ICloudBackupRunOptions) => Promise<ICloudBackupRunResult>;
  notice: (cause: ICloudBackupNoticeCause) => { title: string; body: string };
  now: () => number;
}

export interface ICloudBackupSnapshot {
  /** Undefined until the status file was read. */
  status: ICloudBackupStatus | undefined;
  unavailableInBuild: boolean;
  running: boolean;
  pending: boolean;
}

export interface ICloudBackupController {
  getSnapshot(): ICloudBackupSnapshot;
  subscribe(listener: () => void): () => void;
  start(): Promise<void>;
  /** The app came back to the foreground. */
  foreground(): Promise<void>;
  /** The app left the foreground. */
  leave(): Promise<void>;
  /** iOS started the daily processing task. */
  dailyTask(): Promise<void>;
  conditions(): Promise<ICloudBackupConditions>;
  backUpNow(options: {
    allowsCellularAccess: boolean;
    adoptAccount?: boolean;
  }): Promise<ICloudBackupRunResult | undefined>;
  setAutoBackup(enabled: boolean): Promise<void>;
  acknowledgeIntro(): void;
}

const offline: ICloudBackupConditions = {
  network: 'none',
  constrained: false,
  lowPower: false,
  unlocked: false,
};

function readConditions(value: unknown): ICloudBackupConditions {
  if (typeof value !== 'object' || value === null) return offline;
  const record = value as Record<string, unknown>;
  const network = record.network;
  return {
    network: network === 'wifi' || network === 'cellular' ? network : 'none',
    constrained: record.constrained === true,
    lowPower: record.lowPower === true,
    unlocked: record.unlocked === true,
  };
}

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
  let writes = Promise.resolve();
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
      .then(
        () => undefined,
        () => undefined,
      );
  };
  const usable = () =>
    native !== undefined &&
    snapshot.status !== undefined &&
    !snapshot.unavailableInBuild;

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
  let deciding = false;

  async function automatic(trigger: AutomaticBackupTrigger) {
    await started;
    if (!usable() || snapshot.running || deciding || !native) return false;
    deciding = true;
    try {
      return await decideAndRun(trigger, native.conditions);
    } finally {
      deciding = false;
    }
  }

  async function decideAndRun(
    trigger: AutomaticBackupTrigger,
    conditions: () => Promise<unknown>,
  ) {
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
      return !pending;
    }
    const result = await execute(true, { allowsCellularAccess: false });
    return result.status !== 'failed';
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
    async dailyTask() {
      let success = false;
      try {
        success = await automatic('daily');
        await notify();
      } finally {
        await native?.finishBackgroundTask(success);
      }
    },
    async conditions() {
      return readConditions(await native?.conditions());
    },
    async backUpNow(options) {
      await started;
      if (!usable() || snapshot.running) return undefined;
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
