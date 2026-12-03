import { createOverviewReportSceneReceipt } from '../overviewReportSceneReceipt';

jest.mock('../../navigation/overviewNativeSceneAdmission', () => ({
  waitForOverviewNativeScene: jest.fn(),
  readOverviewNativeSceneIdentity: jest.fn(),
}));

const first = { window: 'synthetic-window', lock: 'synthetic-lock', active: 7 };

test('waits for native scene before sampling initial identity and forbids crossing a native active generation', async () => {
  let resolveReady: (value: boolean) => void = () => {};
  const held = new Promise<boolean>(resolve => {
    resolveReady = resolve;
  });
  const wait = jest.fn().mockReturnValueOnce(held).mockResolvedValue(true);
  const read = jest.fn().mockResolvedValue(first);
  const receipt = createOverviewReportSceneReceipt(
    new AbortController().signal,
    () => true,
    { wait, read },
  );
  const opening = receipt.open();
  expect(read).not.toHaveBeenCalled();
  resolveReady(true);
  await expect(opening).resolves.toBe(true);
  read.mockResolvedValue({ ...first, active: 8 });
  await expect(receipt.confirmRead()).resolves.toBe(false);
  read.mockResolvedValue(first);
  await expect(receipt.confirmRead()).resolves.toBe(false);
});

test.each([
  { ...first, window: 'different-window', active: 9 },
  { ...first, lock: 'different-lock', active: 9 },
  { ...first, active: 7 },
])(
  'settled return accepts advancing same owner, then permanently denies mismatch or rollback: %o',
  async next => {
    const read = jest.fn().mockResolvedValue(first);
    const receipt = createOverviewReportSceneReceipt(
      new AbortController().signal,
      () => true,
      { wait: async () => true, read },
    );
    await expect(receipt.open()).resolves.toBe(true);
    await expect(receipt.confirmRead()).resolves.toBe(true);
    read.mockResolvedValue({ ...first, active: 8 });
    await expect(receipt.confirmRetained()).resolves.toBe(true);
    read.mockResolvedValue(next);
    await expect(receipt.confirmRetained()).resolves.toBe(false);
    read.mockResolvedValue({ ...first, active: 10 });
    await expect(receipt.confirmRetained()).resolves.toBe(false);
  },
);

test('persistent owner cancellation during the returned bridge sample forbids stale acknowledgement', async () => {
  let resolveIdentity: (value: typeof first) => void = () => {};
  const held = new Promise<typeof first>(resolve => {
    resolveIdentity = resolve;
  });
  const owner = new AbortController();
  const bridgeReadStarted = Promise.withResolvers<void>();
  const read = jest
    .fn()
    .mockResolvedValueOnce(first)
    .mockImplementationOnce(() => {
      bridgeReadStarted.resolve();
      return held;
    });
  const receipt = createOverviewReportSceneReceipt(owner.signal, () => true, {
    wait: async () => true,
    read,
  });
  await expect(receipt.open()).resolves.toBe(true);
  const proving = receipt.confirmRetained();
  // Retire only after native sampling is in flight, not during readiness.
  await bridgeReadStarted.promise;
  owner.abort();
  resolveIdentity({ ...first, active: 8 });
  await expect(proving).resolves.toBe(false);
});
