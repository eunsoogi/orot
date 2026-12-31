import {
  proveScopedEvidenceCurrent,
  type ScopedEvidenceReceipt,
  type ScopedEvidenceStatus,
} from '../scopedEvidenceProof';
import {
  input,
  owner,
  receipt,
} from '../testSupport/scopedEvidenceProofFixture';

function fixture() {
  let epoch: number | undefined = 1;
  let identity: object | undefined = owner;
  const controller = new AbortController();
  const witness = {
    owner,
    current: jest.fn(async (): Promise<ScopedEvidenceStatus> => 'current'),
  };
  const read = jest.fn(async (): Promise<ScopedEvidenceReceipt | undefined> =>
    epoch === undefined
      ? undefined
      : receipt({ ...input(), epoch, mutationWitness: witness }),
  );
  const settle = jest.fn(async () => true);
  const current = jest.fn();
  const initial = receipt({ ...input(), mutationWitness: witness });
  return {
    witness,
    read,
    settle,
    current,
    controller,
    setEpoch(value: number | undefined) {
      epoch = value;
    },
    setOwner(value: object | undefined) {
      identity = value;
    },
    run: (
      transaction?: Parameters<
        typeof proveScopedEvidenceCurrent
      >[0]['transaction'],
    ) =>
      proveScopedEvidenceCurrent({
        receipt: initial,
        signal: controller.signal,
        isCurrent: () => !controller.signal.aborted,
        owner: () => identity,
        settledEpoch: () => epoch,
        protectedDataAvailable: async () => true,
        waitForSettlement: settle,
        onCurrent: current,
        read,
        transaction,
      }),
  };
}

test('a newly settled forward epoch rechecks the exact original witness and returns its proved epoch', async () => {
  const f = fixture();
  f.witness.current.mockImplementationOnce(async () => {
    f.setEpoch(undefined);
    return 'unavailable';
  });
  f.settle.mockImplementationOnce(async () => {
    f.setEpoch(2);
    return true;
  });
  await expect(f.run()).resolves.toBe('current');
  expect(f.settle).toHaveBeenCalledTimes(1);
  expect(f.read).toHaveBeenCalledTimes(1);
  expect(f.current).toHaveBeenCalledWith(2);
  expect(f.witness.current.mock.calls).toHaveLength(3);
  expect(f.witness.current).toHaveBeenLastCalledWith(
    expect.objectContaining({ fromEpoch: 1, toEpoch: 2 }),
  );
});

test('an initial pending owner waits exactly once for actual settlement', async () => {
  const f = fixture();
  f.setEpoch(undefined);
  f.settle.mockImplementationOnce(async () => {
    f.setEpoch(2);
    return true;
  });
  await expect(f.run()).resolves.toBe('current');
  expect(f.settle).toHaveBeenCalledTimes(1);
  expect(f.current).toHaveBeenCalledWith(2);
});

test('a new epoch during reread cannot publish its old receipt', async () => {
  const f = fixture();
  f.setEpoch(2);
  f.read.mockImplementationOnce(async () => {
    f.setEpoch(3);
    return receipt({ ...input(), epoch: 2, mutationWitness: f.witness });
  });
  await expect(f.run()).resolves.toBe('current');
  expect(f.read).toHaveBeenCalledTimes(2);
  expect(f.current).toHaveBeenCalledTimes(1);
  expect(f.current).toHaveBeenCalledWith(3);
  expect(f.witness.current).toHaveBeenLastCalledWith(
    expect.objectContaining({ fromEpoch: 1, toEpoch: 3 }),
  );
});

test('a relevant original witness touch cannot become current after equivalent restore', async () => {
  const f = fixture();
  f.witness.current.mockImplementationOnce(async () => {
    f.setEpoch(2);
    return 'changed';
  });
  await expect(f.run()).resolves.toBe('changed');
  expect(f.settle).not.toHaveBeenCalled();
  expect(f.current).not.toHaveBeenCalled();
  expect(f.read).not.toHaveBeenCalled();
});

test.each([
  'no-progress',
  'owner-change',
  'cancelled',
  'settlement-fail',
] as const)(
  'wait refuses %s without rearming or emitting a current epoch',
  async mode => {
    const f = fixture();
    f.witness.current.mockImplementationOnce(async () => {
      f.setEpoch(undefined);
      return 'unavailable';
    });
    f.settle.mockImplementationOnce(async () => {
      if (mode === 'owner-change') f.setOwner({});
      if (mode === 'cancelled') f.controller.abort();
      f.setEpoch(mode === 'no-progress' ? 1 : 2);
      return mode !== 'settlement-fail';
    });
    await expect(f.run()).resolves.toBe(
      mode === 'owner-change'
        ? 'changed'
        : mode === 'cancelled'
          ? 'cancelled'
          : 'unavailable',
    );
    expect(f.settle).toHaveBeenCalledTimes(1);
    expect(f.current).not.toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
  },
);

test('same settled epoch with unknown witness is not retried', async () => {
  const f = fixture();
  f.witness.current.mockResolvedValue('unavailable');
  await expect(f.run()).resolves.toBe('unavailable');
  expect(f.settle).not.toHaveBeenCalled();
  expect(f.current).not.toHaveBeenCalled();
});
