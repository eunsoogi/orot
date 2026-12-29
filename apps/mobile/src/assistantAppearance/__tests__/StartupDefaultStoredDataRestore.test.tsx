import '../../../test-support/mocks/hiddenSymbols';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, AppState, NativeModules } from 'react-native';
import { CURRENT_SCHEMA_VERSION } from '@orot/storage';
import {
  getGenericPassword,
  setGenericPassword,
  STORAGE_TYPE,
} from 'react-native-keychain';
import { getDatabaseFileState } from '../../backup/nativeBackupMigration';
import { t } from '../../i18n';
import { AssistantAppearanceProvider } from '../AssistantAppearanceProvider';

// Evaluate the shipping lazy entry points with the existing Metro-to-Jest loader.
jest.mock('../../appEntry/storedDataRestore', () =>
  (
    require('../../../test-support/loadLocalEntryPoint') as typeof import('../../../test-support/loadLocalEntryPoint')
  ).loadLocalEntryPoint('src/appEntry/storedDataRestore'),
);
jest.mock('../../backup/iCloudBackupRestore', () =>
  (
    require('../../../test-support/loadLocalEntryPoint') as typeof import('../../../test-support/loadLocalEntryPoint')
  ).loadLocalEntryPoint('src/backup/iCloudBackupRestore'),
);
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-library',
  open: jest.fn(),
}));
jest.mock('../../backup/nativeBackupMigration', () => ({
  getDatabaseFileState: jest.fn(),
}));
jest.mock('../appearanceStore', () => ({
  appearanceStore: {
    load: jest.fn(async () => {
      throw { code: 'PARTIAL_DATABASE_FILE_SET' };
    }),
  },
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED: 'u', WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'd' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));
jest.mock(
  '../../layout/SafeAreaLayout',
  () => (props: { children: never }) => props.children,
);

const offer = {
  snapshotID: 'synthetic-snapshot',
  createdAt: 1,
  deviceLabel: 'synthetic-device',
  schemaVersion: CURRENT_SCHEMA_VERSION,
  totalCipherSize: 2048,
  keyID: 'synthetic-backup-key-id',
  keyAvailable: true,
};

const key = 'ab'.repeat(32);
const prepared = {
  token: 'synthetic-restore-token',
  directory: '/synthetic-restore-stage',
  snapshotName: 'source.db',
  restoredName: 'checked.db',
  key: 'cd'.repeat(32),
  schemaVersion: CURRENT_SCHEMA_VERSION,
};
const openSQLite = jest.requireMock('@op-engineering/op-sqlite').open;
const backup = {
  availability: jest.fn(async () => 'available'),
  restoreOffers: jest.fn(async () => [offer]),
  hasRestoreKey: jest.fn(async () => true),
  conditions: jest.fn<Promise<{ network: 'wifi' | 'cellular' }>, []>(),
  prepareRestore: jest.fn(async () => prepared),
  installRestore: jest.fn(),
  discardRestore: jest.fn(async () => undefined),
};
const original = NativeModules.ICloudBackupModule;
const initialPhase = AppState.currentState;
const action = 'startup-stored-data-app-restore-run';

beforeEach(() => {
  jest.clearAllMocks();
  openSQLite.mockReset();
  jest.mocked(getDatabaseFileState).mockReset();
  NativeModules.ICloudBackupModule = backup;
  AppState.currentState = 'active';
  jest.mocked(getGenericPassword).mockResolvedValue({
    service: 'synthetic',
    username: 'database',
    password: key,
    storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
  });
});

afterEach(() => {
  NativeModules.ICloudBackupModule = original;
  AppState.currentState = initialPhase;
  jest.restoreAllMocks();
});

async function openDefaultRestore() {
  await render(
    <AssistantAppearanceProvider>{null}</AssistantAppearanceProvider>,
  );
  expect(
    await screen.findByText(t('storageRecovery.partial.title')),
  ).toBeTruthy();
  const button = await screen.findByTestId(action);
  await act(async () => {
    fireEvent.press(button);
  });
}

test('default restore verifies the staged copy without opening it for writing or creating it', async () => {
  backup.conditions.mockResolvedValue({ network: 'wifi' });
  const fileState = jest.mocked(getDatabaseFileState);
  fileState.mockResolvedValueOnce('partial').mockResolvedValueOnce('present');
  const copy = {
    execute: jest.fn(async (sql: string) => ({
      rows:
        sql === 'PRAGMA orot_icloud_restore_snapshot.user_version'
          ? [{ user_version: CURRENT_SCHEMA_VERSION }]
          : [],
    })),
    transaction: async (work: (tx: object) => Promise<void>) =>
      work({ execute: async () => ({ rows: [] }) }),
    closeAsync: jest.fn(async () => undefined),
  };
  const checked = {
    execute: jest.fn(async () => ({ rows: [] as Record<string, unknown>[] })),
    closeAsync: jest.fn(async () => undefined),
  };
  checked.execute
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ quick_check: 'ok' }] })
    .mockResolvedValueOnce({
      rows: [{ user_version: CURRENT_SCHEMA_VERSION }],
    });
  openSQLite.mockReturnValueOnce(copy).mockReturnValueOnce(checked);

  await openDefaultRestore();

  expect(await screen.findByRole('alert')).toHaveTextContent(
    t('restore.failed.databasePresent'),
  );
  expect(backup.prepareRestore).toHaveBeenCalledTimes(1);
  expect(backup.prepareRestore).toHaveBeenCalledWith(offer.snapshotID, {
    userInitiated: true,
    allowsCellularAccess: false,
    maxSchemaVersion: CURRENT_SCHEMA_VERSION,
  });
  expect(openSQLite).toHaveBeenCalledTimes(2);
  expect(openSQLite).toHaveBeenNthCalledWith(2, {
    name: prepared.restoredName,
    location: prepared.directory,
    encryptionKey: key,
    readOnly: true,
    failOnCreate: true,
  });
  expect(checked.execute.mock.calls).toEqual([
    ['PRAGMA cipher_integrity_check'],
    ['PRAGMA quick_check'],
    ['PRAGMA main.user_version'],
  ]);
  expect(copy.closeAsync).toHaveBeenCalledTimes(1);
  expect(checked.closeAsync).toHaveBeenCalledTimes(1);
  expect(backup.discardRestore).toHaveBeenCalledWith(prepared.token);
  expect(backup.installRestore).not.toHaveBeenCalled();
  expect(setGenericPassword).not.toHaveBeenCalled();
});

test('a malformed staged result discards only its token without opening SQLite', async () => {
  backup.conditions.mockResolvedValue({ network: 'wifi' });
  jest.mocked(getDatabaseFileState).mockResolvedValueOnce('partial');
  backup.prepareRestore.mockResolvedValueOnce({
    ...prepared,
    restoredName: 'nested/checked.db',
  });
  await openDefaultRestore();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    t('restore.failed.body', { code: 'failed' }),
  );
  expect(backup.discardRestore).toHaveBeenCalledTimes(1);
  expect(backup.discardRestore).toHaveBeenCalledWith(prepared.token);
  expect(openSQLite).not.toHaveBeenCalled();
  expect(backup.installRestore).not.toHaveBeenCalled();
});

test('cancelling the cellular confirmation never starts a restore from saved records', async () => {
  backup.conditions.mockResolvedValue({ network: 'cellular' });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await openDefaultRestore();
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  const [title, , buttons, options] = alert.mock.calls[0]!;
  expect(title).toBe(t('restore.cellular.title'));
  expect(options).toEqual({ cancelable: false });
  const cancel = buttons?.find(button => button.style === 'cancel');
  expect(cancel?.text).toBe(t('restore.cellular.cancel'));
  expect(cancel?.onPress).toEqual(expect.any(Function));
  expect(backup.prepareRestore).not.toHaveBeenCalled();
  expect(screen.getByTestId(action)).toBeDisabled();
  await act(async () => {
    fireEvent.press(screen.getByTestId(action));
  });
  expect(alert).toHaveBeenCalledTimes(1);

  await act(async () => cancel?.onPress?.());
  await waitFor(() => expect(screen.getByTestId(action)).toBeEnabled());

  expect(backup.restoreOffers).toHaveBeenCalledTimes(1);
  expect(backup.hasRestoreKey).toHaveBeenCalledWith(offer.keyID);
  expect(backup.conditions).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByTestId(action)).toBeEnabled();
  expect(getDatabaseFileState).not.toHaveBeenCalled();
  expect(openSQLite).not.toHaveBeenCalled();
  expect(backup.prepareRestore).not.toHaveBeenCalled();
  expect(backup.installRestore).not.toHaveBeenCalled();
  expect(backup.discardRestore).not.toHaveBeenCalled();
  expect(setGenericPassword).not.toHaveBeenCalled();
  expect(screen.queryByText(t('restore.failed.network'))).toBeNull();
});
