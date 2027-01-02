import {
  officialDatabaseFacade,
  NativeTransactionControlError,
  type NativeSqlCipherFacade,
  type NativeSettlement,
  type NativeSqlCipherTransaction,
} from '../officialDatabaseFacade';

function nativeFixture() {
  const native: NativeSqlCipherTransaction = {
    execute: jest.fn(async () => ({ rows: [], rowsAffected: 1 })),
    finish: jest.fn(async (commit: boolean): Promise<NativeSettlement> => ({
      outcome: commit ? 'committed' : 'rolled_back',
      controlCode: 0,
    })),
    finishSync: jest.fn(commit => ({
      outcome: commit ? 'committed' : 'rolled_back',
      controlCode: 0,
    })),
    release: jest.fn(),
  };
  const raw: NativeSqlCipherFacade = {
    execute: jest.fn(async () => ({ rows: [] })),
    executeSync: jest.fn(() => ({ rows: [] })),
    beginOwnedTransaction: jest.fn(async () => native),
    selectOwnedTransactions: jest.fn(),
    closeOwnedPhysical: jest.fn(async () => undefined),
    interrupt: jest.fn(),
  };
  return { native, raw, database: officialDatabaseFacade(raw) };
}

it('uses the same physical owner and native settlement for each queued callback', async () => {
  const { database, raw, native } = nativeFixture();
  const observe = jest.fn();
  const trace: string[] = [];
  let release!: () => void;
  const waiting = new Promise<void>(resolve => {
    release = resolve;
  });
  const one = database.transactionWithSettlement(async tx => {
    trace.push('one');
    await tx.execute('INSERT INTO example VALUES(?)', [7]);
    await waiting;
  }, observe);
  const two = database.transactionWithSettlement(async () => {
    trace.push('two');
  }, observe);
  await Promise.resolve();
  await Promise.resolve();
  expect(raw.beginOwnedTransaction).toHaveBeenCalledTimes(1);
  release();
  await Promise.all([one, two]);
  expect(trace).toEqual(['one', 'two']);
  expect(native.finish).toHaveBeenNthCalledWith(1, true);
  expect(native.finish).toHaveBeenNthCalledWith(2, true);
  expect(observe.mock.calls).toEqual([['committed'], ['committed']]);
  expect(native.release).toHaveBeenCalledTimes(2);
  database.selectOwnedTransactions();
  database.interrupt();
  await database.closeAsync!();
  expect(raw.selectOwnedTransactions).toHaveBeenCalledTimes(1);
  expect(raw.interrupt).toHaveBeenCalledTimes(1);
  expect(raw.closeOwnedPhysical).toHaveBeenCalledTimes(1);
});

it('reports actual rollback, not a fabricated commit after a thrown callback', async () => {
  const { database, native } = nativeFixture();
  const observe = jest.fn();
  const error = new Error('callback');
  await expect(
    database.transactionWithSettlement(async () => {
      throw error;
    }, observe),
  ).rejects.toBe(error);
  expect(native.finish).toHaveBeenCalledWith(false);
  expect(observe).toHaveBeenCalledWith('rolled_back');
});

it('reports unconfirmed when native control cannot establish settlement', async () => {
  const { database, native } = nativeFixture();
  jest
    .mocked(native.finish)
    .mockRejectedValue(new Error('physical control failed'));
  const observe = jest.fn();
  const error = new Error('callback');
  await expect(
    database.transactionWithSettlement(async () => {
      throw error;
    }, observe),
  ).rejects.toBe(error);
  expect(observe).toHaveBeenCalledWith('unconfirmed');
  expect(native.release).toHaveBeenCalledTimes(1);
});

it('keeps synchronous explicit rollback as the exact native terminal receipt', async () => {
  const { database, native } = nativeFixture();
  const observe = jest.fn();
  await database.transactionWithSettlement(async tx => {
    tx.rollback();
  }, observe);
  expect(native.finishSync).toHaveBeenCalledWith(false);
  expect(native.finish).not.toHaveBeenCalled();
  expect(observe).toHaveBeenCalledWith('rolled_back');
});

it.each([
  { outcome: 'rolled_back', controlCode: 5 },
  { outcome: 'unconfirmed', controlCode: 5 },
  { outcome: 'rolled_back', controlCode: 261 },
] as const)(
  'delivers the exact native control receipt on failed COMMIT: %j',
  async receipt => {
    const { database, native } = nativeFixture();
    jest.mocked(native.finish).mockResolvedValue(receipt);
    const observe = jest.fn();
    const attempt = database.transactionWithSettlement(
      async () => undefined,
      observe,
    );
    await expect(attempt).rejects.toBeInstanceOf(NativeTransactionControlError);
    await expect(attempt).rejects.toMatchObject({ receipt });
    expect(observe).toHaveBeenCalledWith(receipt.outcome);
    expect(native.finish).toHaveBeenCalledTimes(1);
    expect(native.release).toHaveBeenCalledTimes(1);
  },
);
