import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import {
  wakeMemoryReadAfterUnlock,
  type MemoryUnlockRead,
} from '../wakeMemoryReadAfterUnlock';

jest.mock('../../encounterReview/localEncounterProtection', () => ({
  bindLocalProtectedDataGeneration: jest.fn(),
}));
jest.mock('../../storage/nativeProtectedData', () => ({
  createNativeProtectedDataWitness: jest.fn(),
}));

function heldProof() {
  let finish!: (available: boolean) => void;
  const promise = new Promise<boolean>(resolve => {
    finish = resolve;
  });
  return { promise, finish };
}

function fixture() {
  const remove = jest.fn();
  let notifyAvailable: (() => void) | undefined;
  let notifyLoss: (() => void) | undefined;
  const verify = jest.fn<Promise<boolean>, []>().mockResolvedValue(true);
  const subscribeToLoss = jest.fn(
    (loss: () => void, foregroundOnly?: boolean, available?: () => void) => {
      if (foregroundOnly) notifyLoss = loss;
      notifyAvailable = available;
      return remove;
    },
  );
  jest.mocked(bindLocalProtectedDataGeneration).mockReturnValue(verify);
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    isForeground: () => true,
    readAvailability: async () => true,
    confirmAvailable: verify,
    subscribeToLoss,
  });
  return {
    remove,
    verify,
    available: () => notifyAvailable?.(),
    foregroundRoundTrip: () => notifyLoss?.(),
  };
}

afterEach(() => jest.clearAllMocks());

test('recovers once after a verified native unlock, not from a foreground change alone', async () => {
  const f = fixture();
  const delivered = heldProof();
  const refresh = jest.fn(async (recovery: MemoryUnlockRead) => {
    delivered.finish(await recovery.confirm());
  });
  const stop = wakeMemoryReadAfterUnlock(
    { code: '-25308' },
    () => true,
    refresh,
  );
  try {
    f.foregroundRoundTrip();
    expect(f.verify).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    f.available();
    f.available();
    await expect(delivered.promise).resolves.toBe(true);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(f.verify).toHaveBeenCalledTimes(2);
  } finally {
    stop?.();
  }
  expect(f.remove).toHaveBeenCalledTimes(1);
});

test('retires a held final proof after background and return on the same route', async () => {
  const f = fixture();
  const entered = heldProof();
  const held = heldProof();
  const delivered = heldProof();
  f.verify.mockResolvedValueOnce(true).mockImplementationOnce(async () => {
    entered.finish(true);
    return held.promise;
  });
  const refresh = jest.fn(async (recovery: MemoryUnlockRead) => {
    delivered.finish((await recovery.confirm()) && recovery.current());
  });
  const stop = wakeMemoryReadAfterUnlock(
    { code: '-25308' },
    () => true,
    refresh,
  );
  try {
    f.available();
    await entered.promise;
    f.foregroundRoundTrip();
    held.finish(true);
    await expect(delivered.promise).resolves.toBe(false);
    f.available();
    expect(refresh).toHaveBeenCalledTimes(1);
  } finally {
    stop?.();
  }
  expect(f.remove).toHaveBeenCalledTimes(1);
});
