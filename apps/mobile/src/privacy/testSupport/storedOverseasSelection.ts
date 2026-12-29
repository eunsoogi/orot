import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  createUnifiedConsentChoicesStore,
  unifiedConsentChoicesStore,
} from '../../storage/unifiedConsentChoices';

/** The overseas row in a real table, unselected at first. A test that uses it also
 * replaces the shared "already selected" setup with the actual selection module. */
export function storedOverseasSelection(filename = ':memory:') {
  const connection = openSqliteTestDatabase(filename);
  const openNotice = (version?: string) => {
    const store = createUnifiedConsentChoicesStore(
      connection.database,
      version,
    );
    jest
      .spyOn(unifiedConsentChoicesStore, 'read')
      .mockImplementation(store.read);
    jest
      .spyOn(unifiedConsentChoicesStore, 'choose')
      .mockImplementation(store.choose);
  };
  openNotice();
  return {
    database: connection.database,
    openNotice,
    choose: (overseasTransfer: boolean) =>
      unifiedConsentChoicesStore.choose({ overseasTransfer }),
    close: connection.close,
  };
}
