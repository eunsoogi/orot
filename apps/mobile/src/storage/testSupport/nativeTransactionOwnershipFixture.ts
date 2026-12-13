import type { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';

export function fixtureReceipt(
  f: ReturnType<typeof openOpSqliteFileQueue>,
  loseAfterCommit?: () => Error | undefined,
): NativeSettledTransaction {
  return async (work, observe) => {
    try {
      await f.database.transaction(work);
      const lost = loseAfterCommit?.();
      if (lost) throw lost;
      observe('committed');
    } catch (error) {
      // This host-only shim is intentionally opaque on failures, including
      // when the test loses the actual post-COMMIT acknowledgement.
      observe('unconfirmed');
      throw error;
    }
  };
}

export function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { release, wait };
}
