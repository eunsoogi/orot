import type { SqlDatabase } from '@orot/storage';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import { guardedNativeDatabase } from '../protectedReadEpoch';

export function fixtureReceipt(
  f: { database: SqlDatabase },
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

/** Reuse the native capability while keeping test readers and their epochs unchanged. */
export function ownedSqliteFixtureDatabase(database: SqlDatabase) {
  return guardedNativeDatabase(
    database,
    undefined,
    fixtureReceipt({ database }),
  );
}

export function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { release, wait };
}
