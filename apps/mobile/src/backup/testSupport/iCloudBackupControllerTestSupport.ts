import {
  createICloudBackupController,
  type ICloudBackupSchedulingNative,
} from '../iCloudBackupController';
import type { ICloudBackupRunResult } from '../iCloudBackupRun';
import {
  parseICloudBackupStatus,
  serializeICloudBackupStatus,
  initialICloudBackupStatus,
  type ICloudBackupStatus,
} from '../iCloudBackupStatus';
import type { ICloudBackupAvailability } from '../iCloudBackupAvailability';

/** A controller over an in-memory native module, for controller tests. */
export const committedRun: ICloudBackupRunResult = {
  status: 'committed',
  uploadedFiles: 1,
  reusedFiles: 0,
  skippedFiles: 0,
  maxFileBytes: 13_388_218_368,
  cleanup: 'done',
};

/** A run that waits until the test settles it. */
export function heldRun() {
  let settle: (value: ICloudBackupRunResult) => void = () => undefined;
  const promise = new Promise<ICloudBackupRunResult>(resolve => {
    settle = resolve;
  });
  return { promise, settle };
}

export const NOW = 1_800_000_000_000;

export function setup({
  stored = initialICloudBackupStatus,
  availability = 'available' as ICloudBackupAvailability,
  pending = true,
  conditions = {
    network: 'wifi',
    constrained: false,
    lowPower: false,
    unlocked: true,
  } as Record<string, unknown>,
  result = committedRun as ICloudBackupRunResult,
  native = true,
  now = () => NOW,
}: {
  stored?: ICloudBackupStatus;
  availability?: ICloudBackupAvailability;
  pending?: boolean;
  conditions?: Record<string, unknown>;
  result?: ICloudBackupRunResult;
  native?: boolean;
  now?: () => number;
} = {}) {
  let file = serializeICloudBackupStatus(stored);
  const module: jest.Mocked<ICloudBackupSchedulingNative> = {
    readStatus: jest.fn(async () => file),
    writeStatus: jest.fn(async (text: string) => {
      file = text;
    }),
    conditions: jest.fn(async () => conditions),
    pendingChanges: jest.fn(async () => pending),
    scheduleBackgroundTask: jest.fn(async () => true),
    hasBackgroundTask: jest.fn(async () => false),
    finishBackgroundTask: jest.fn(async (_success: boolean) => true),
    beginBackgroundWindow: jest.fn(async () => true),
    endBackgroundWindow: jest.fn(async () => true),
    postNotice: jest.fn(async (_title: string, _body: string) => 'posted'),
  };
  const run = jest.fn(async () => result);
  const controller = createICloudBackupController({
    native: native ? module : undefined,
    availability: async () => availability,
    accountState: async () => availability,
    run,
    notice: cause => ({ title: 'title', body: cause }),
    now,
  });
  return {
    controller,
    module,
    run,
    file: () => parseICloudBackupStatus(file),
  };
}

export const flush = () =>
  new Promise<void>(resolve => setImmediate(() => resolve()));

/** Holds the next conditions read so a decision stays in progress. */
export function holdConditions(module: ReturnType<typeof setup>['module']) {
  let answer: (value: unknown) => void = () => undefined;
  module.conditions.mockImplementationOnce(
    () => new Promise(resolve => (answer = resolve)),
  );
  return (network: string) =>
    answer({ network, constrained: false, lowPower: false, unlocked: true });
}
