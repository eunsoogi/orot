import {
  nativeTransactionAttempt,
  type NativeSettledTransaction,
} from '../nativeTransactionSettlement';

const work = async () => {};
const busy = new Error('transaction failed');

test('keeps the original error and takes rollback only from the native receipt', async () => {
  const transaction: NativeSettledTransaction = async (_, observe) => {
    observe('rolled_back');
    throw busy;
  };
  await expect(nativeTransactionAttempt(transaction, work)).resolves.toEqual({
    settlement: 'rolled_back',
    completed: false,
    error: busy,
  });
});

test('keeps a physically committed transaction distinct from a later callback error', async () => {
  const transaction: NativeSettledTransaction = async (_, observe) => {
    observe('committed');
    throw busy;
  };
  await expect(nativeTransactionAttempt(transaction, work)).resolves.toEqual({
    settlement: 'committed',
    completed: false,
    error: busy,
  });
});

test.each(['missing', 'duplicate', 'unconfirmed'] as const)(
  '%s native receipt does not authorize settlement',
  async mode => {
    const transaction: NativeSettledTransaction = async (_, observe) => {
      if (mode === 'duplicate') {
        observe('committed');
        observe('rolled_back');
      }
      if (mode === 'unconfirmed') observe('unconfirmed');
    };
    await expect(
      nativeTransactionAttempt(transaction, work),
    ).resolves.toMatchObject({
      settlement: 'unconfirmed',
      completed: false,
    });
  },
);
