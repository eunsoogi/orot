import type { ICloudBackupAvailability } from './iCloudBackupAvailability';
import type { ICloudBackupConditions } from './iCloudBackupPolicy';
import type {
  ICloudBackupRunOptions,
  ICloudBackupRunResult,
} from './iCloudBackupRun';
import type {
  ICloudBackupNoticeCause,
  ICloudBackupStatus,
} from './iCloudBackupStatus';

/** Native scheduling and status methods; none of them rejects. */
export interface ICloudBackupSchedulingNative {
  readStatus(): Promise<unknown>;
  writeStatus(text: string): Promise<unknown>;
  conditions(): Promise<unknown>;
  pendingChanges(): Promise<unknown>;
  scheduleBackgroundTask(): Promise<unknown>;
  /** Whether iOS launched the daily task before JavaScript listened. */
  hasBackgroundTask(): Promise<unknown>;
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
  /** Runs a daily task whose start event came before anyone listened. */
  resumeDailyTask(): Promise<void>;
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

export function readConditions(value: unknown): ICloudBackupConditions {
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
