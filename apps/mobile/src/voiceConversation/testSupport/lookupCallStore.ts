import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { everySavedMemoryKind } from '../../memory/testSupport/everySavedMemoryKind';
import { ownLookupDatabase } from '../../memory/testSupport/ownLookupDatabase';
import { putEveryRecordKind } from './everyLookupKind';

/** One synthetic database with every kind a lookup can return, owned by the
 * app for as long as the test file runs. */
export async function lookupCallStore() {
  const restoreFingerprint = installConsentFingerprint();
  const store = await everySavedMemoryKind();
  await store.saveHistory();
  const records = await putEveryRecordKind(store.database);
  ownLookupDatabase(store.database, records);
  return {
    database: store.database,
    records,
    close() {
      store.close();
      restoreFingerprint();
    },
  };
}
