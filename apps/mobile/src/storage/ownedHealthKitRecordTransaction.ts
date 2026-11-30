import {
  createRecordWriter,
  isRecordRepositoryForDatabase,
  type RecordRepository,
  type RecordWriter,
  type SqlDatabase,
} from '@orot/storage';

type ScopedTransaction = (
  operation: Parameters<SqlDatabase['transaction']>[0],
  current: () => boolean,
) => Promise<void>;
type StockTransaction = <T>(
  operation: (writer: RecordWriter) => Promise<T>,
) => Promise<T>;
const connections = new WeakMap<SqlDatabase, ScopedTransaction>();
const repositories = new WeakMap<object, StockTransaction>();

export function registerHealthKitRecordConnection(
  database: SqlDatabase,
  transaction: ScopedTransaction,
) {
  connections.set(database, transaction);
}

export function aliasHealthKitRecordConnection(
  owner: SqlDatabase,
  facade: SqlDatabase,
) {
  const transaction = connections.get(owner);
  if (transaction) connections.set(facade, transaction);
}

export function bindHealthKitRecordTransaction(
  stock: RecordRepository,
  repository: RecordRepository,
  database: SqlDatabase,
  current: () => boolean,
) {
  if (!isRecordRepositoryForDatabase(stock, database)) return;
  const transaction = connections.get(database);
  if (!transaction) return;
  repositories.set(repository, async operation => {
    let result: { value: Awaited<ReturnType<typeof operation>> } | undefined;
    await transaction(async tx => {
      // The HealthKit callback gets the stock typed writer, never SQL/control.
      result = { value: await operation(createRecordWriter(tx)) };
    }, current);
    if (!result || !current())
      throw new Error('HealthKit writer is unavailable.');
    return result.value;
  });
}

export function ownedHealthKitRecordTransaction(repository: object) {
  return repositories.get(repository);
}
