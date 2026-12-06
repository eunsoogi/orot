import {
  listReadableStoredRecords,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';

type RecordKind = Parameters<RecordRepository['list']>[0];

/** A repository that can also list only the records that parse. */
export type ReadableRecordRepository = RecordRepository & {
  listReadable?: <K extends RecordKind>(
    kind: K,
  ) => ReturnType<typeof listReadableStoredRecords<K>>;
};

const owners = new WeakMap<RecordRepository, SqlDatabase>();

/** The database owner a repository was attached to, if any. */
export function readableRecordOwner(records: RecordRepository) {
  return owners.get(records);
}

/** Give the app's repository a display list that a row an older build wrote
 * cannot fail (#3150). The same object: owners compare it by identity. */
export function attachReadableRecordList(
  records: RecordRepository,
  database: SqlDatabase,
) {
  (records as ReadableRecordRepository).listReadable = kind =>
    listReadableStoredRecords(database, kind);
  owners.set(records, database);
  return records;
}
