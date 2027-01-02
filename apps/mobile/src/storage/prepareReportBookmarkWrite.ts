import type { SqlDatabase } from '@orot/storage';
import { transactionWithAdmission } from './databaseAdmission';

/** Check before setup, at writer entry, and again once the guarded queue admits the write. */
export async function prepareReportBookmarkWrite(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  current: () => boolean,
  confirmProtected?: () => Promise<boolean | null>,
) {
  const admitted = async () =>
    current() &&
    (!confirmProtected || (await confirmProtected()) === true) &&
    current();
  if (!(await admitted())) return;
  await ensure();
  if (!(await admitted())) return;
  return (write: Parameters<SqlDatabase['transaction']>[0]) =>
    confirmProtected
      ? transactionWithAdmission(database, admitted, write)
      : database.transaction(write);
}
