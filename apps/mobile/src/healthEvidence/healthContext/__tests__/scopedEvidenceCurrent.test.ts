import {
  proveScopedEvidenceCurrent,
  type ScopedEvidenceReceipt,
  type ScopedEvidenceStatus,
} from '../scopedEvidenceProof';
import {
  input,
  owner,
  member,
  receipt,
} from '../testSupport/scopedEvidenceProofFixture';

function checkFixture() {
  const controller = new AbortController();
  let currentOwner: object | undefined = owner;
  let epoch: number | undefined = 1;
  let current = true;
  let protectedData = true;
  const witness = {
    owner,
    current: jest.fn(async (): Promise<ScopedEvidenceStatus> => 'current'),
  };
  const read = jest.fn(async (): Promise<ScopedEvidenceReceipt | undefined> =>
    epoch === undefined
      ? undefined
      : receipt({ ...input(), epoch, mutationWitness: witness }),
  );
  const access = jest.fn(async () => protectedData);
  return {
    controller,
    witness,
    read,
    access,
    setOwner(value: object | undefined) {
      currentOwner = value;
    },
    setEpoch(value: number | undefined) {
      epoch = value;
    },
    retire() {
      current = false;
    },
    lock() {
      protectedData = false;
    },
    run: () =>
      proveScopedEvidenceCurrent({
        receipt: receipt({ ...input(), mutationWitness: witness }),
        signal: controller.signal,
        isCurrent: () => current,
        owner: () => currentOwner,
        settledEpoch: () => epoch,
        protectedDataAvailable: access,
        read,
      }),
  };
}

test('unchanged settled owner skips reread; an unrelated settled tick must prove exact scope again', async () => {
  const f = checkFixture();
  await expect(f.run()).resolves.toBe('current');
  expect(f.read).not.toHaveBeenCalled();
  f.setEpoch(2);
  await expect(f.run()).resolves.toBe('current');
  expect(f.read).toHaveBeenCalledTimes(1);
  expect(f.access).toHaveBeenCalledTimes(5);
});

test.each([
  ['pending', 'unavailable'],
  ['owner-missing', 'unavailable'],
  ['owner-replaced', 'changed'],
  ['locked', 'unavailable'],
  ['retired', 'cancelled'],
  ['aborted', 'cancelled'],
] as const)('fails closed before a fresh read (%s)', async (mode, status) => {
  const f = checkFixture();
  if (mode === 'pending') f.setEpoch(undefined);
  if (mode === 'owner-missing') f.setOwner(undefined);
  if (mode === 'owner-replaced') f.setOwner({});
  if (mode === 'locked') f.lock();
  if (mode === 'retired') f.retire();
  if (mode === 'aborted') f.controller.abort();
  await expect(f.run()).resolves.toBe(status);
  expect(f.read).not.toHaveBeenCalled();
});

test.each([
  ['pending', 'unavailable'],
  ['changed-tick', 'unavailable'],
  ['owner-replaced', 'changed'],
  ['locked', 'unavailable'],
  ['retired', 'cancelled'],
  ['aborted', 'cancelled'],
  ['no-receipt', 'unavailable'],
  ['old-epoch', 'unavailable'],
  ['member-changed', 'changed'],
  ['read-error', 'unavailable'],
] as const)(
  'fails closed across a real reread boundary (%s)',
  async (mode, status) => {
    const f = checkFixture();
    f.setEpoch(2);
    f.read.mockImplementation(async () => {
      const value = input();
      if (mode === 'pending') f.setEpoch(undefined);
      if (mode === 'changed-tick') f.setEpoch(3);
      if (mode === 'owner-replaced') f.setOwner({});
      if (mode === 'locked') f.lock();
      if (mode === 'retired') f.retire();
      if (mode === 'aborted') f.controller.abort();
      if (mode === 'no-receipt') return undefined;
      if (mode === 'old-epoch')
        return receipt({ ...value, mutationWitness: f.witness });
      if (mode === 'member-changed')
        value.groups[0]!.members[0] = member('a', 'r3');
      if (mode === 'read-error') throw Error('synthetic unavailable');
      return receipt({ ...value, epoch: 2, mutationWitness: f.witness });
    });
    await expect(f.run()).resolves.toBe(status);
    expect(f.read).toHaveBeenCalledTimes(1);
  },
);

test.each(['changed', 'unavailable', 'cancelled'] as const)(
  'an actual scope event, including restored data, defeats equivalent final bytes (%s)',
  async status => {
    const f = checkFixture();
    f.setEpoch(2);
    f.witness.current.mockResolvedValue(status);
    await expect(f.run()).resolves.toBe(status);
    expect(f.read).not.toHaveBeenCalled();
  },
);

test('even unchanged JS epoch checks the stock witness for external changes', async () => {
  const f = checkFixture();
  f.witness.current.mockResolvedValue('unavailable');
  await expect(f.run()).resolves.toBe('unavailable');
  expect(f.read).not.toHaveBeenCalled();
});

test('a scope change observed after the equivalent reread still refuses publication', async () => {
  const f = checkFixture();
  f.setEpoch(2);
  f.witness.current
    .mockResolvedValueOnce('current')
    .mockResolvedValueOnce('changed');
  await expect(f.run()).resolves.toBe('changed');
  expect(f.read).toHaveBeenCalledTimes(1);
});

test('an unrelated replacement witness cannot lend authority to an equivalent new snapshot', async () => {
  const f = checkFixture();
  f.setEpoch(2);
  f.read.mockResolvedValue(
    receipt({ ...input(), epoch: 2, mutationWitness: { ...f.witness } }),
  );
  await expect(f.run()).resolves.toBe('unavailable');
});

test('a legacy receipt permits only its original epoch, not a later equivalent read', async () => {
  const read = jest.fn(async () => receipt({ ...input(), epoch: 2 }));
  const result = await proveScopedEvidenceCurrent({
    receipt: receipt(),
    signal: new AbortController().signal,
    isCurrent: () => true,
    owner: () => owner,
    settledEpoch: () => 2,
    protectedDataAvailable: async () => true,
    read,
  });
  expect(result).toBe('unavailable');
  expect(read).not.toHaveBeenCalled();
});
