import type { NativeSettledTransaction } from './nativeTransactionSettlement';

/** Pin selection and physical retirement to one exact native handle before
 * the encrypted storage API can expose it to callers. */
export function inspectSelectedDatabaseConnection(connection: object) {
  const closePhysical = Reflect.get(connection, 'closeOwnedPhysical') as
    (() => Promise<void>) | undefined;
  const transaction = Reflect.get(connection, 'transactionWithSettlement') as
    NativeSettledTransaction | undefined;
  const select = Reflect.get(connection, 'selectOwnedTransactions') as
    (() => void) | undefined;
  return {
    select() {
      if (
        typeof select !== 'function' ||
        typeof transaction !== 'function' ||
        typeof closePhysical !== 'function'
      ) {
        throw new Error('Native database settlement is unavailable.');
      }
      select.call(connection);
      return transaction.bind(connection);
    },
    async retire() {
      if (typeof closePhysical !== 'function')
        throw new Error('Native database closure is unavailable.');
      await closePhysical.call(connection);
    },
  };
}
