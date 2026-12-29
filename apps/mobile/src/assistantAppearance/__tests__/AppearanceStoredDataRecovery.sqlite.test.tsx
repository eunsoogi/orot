import '../../../test-support/mocks/hiddenSymbols';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, AppState, Linking, NativeModules } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { settledTestConnection } from '../testSupport/settledTestConnection';
import { t } from '../../i18n';
import { AssistantAppearanceProvider } from '../AssistantAppearanceProvider';
import { ICLOUD_RESTORE_GUIDE_URL } from '../../appEntry/StartupStoredDataRecoveryScreen';

/* The test iPhone's state: no `orot-secure.db` in a new container while iOS
 * kept the Keychain key and marker. The real secure open, first-run path and
 * migrations run; the native driver, Keychain and file state are simulated. */

jest.setTimeout(60_000);
jest.mock('../appearanceStore', () => {
  const actual = jest.requireActual('../appearanceStore');
  return {
    ...actual,
    appearanceStore: actual.createAppearanceStore(() =>
      require('../../storage/secureDatabase').openLocalAgentMemoryDatabase(),
    ),
  };
});
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-library',
  isSQLCipher: () => true,
  open: jest.fn(),
  openAppCanonicalDatabase: jest.fn(),
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED: 'u', WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'd' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));
jest.mock('../../backup/nativeBackupMigration', () => ({
  getDatabaseFileState: jest.fn(),
  isDatabaseKeyBackupEligible: jest.fn(async () => true),
  migrateDatabaseKeyForBackup: jest.fn(async () => 'alreadyEligible'),
}));
jest.mock('../../layout/SafeAreaLayout', () => {
  const { createElement } = require('react') as typeof import('react');
  const { View } = require('react-native') as typeof import('react-native');
  return (p: { children: never; scrollTestID?: string }) =>
    createElement(View, { testID: p.scrollTestID }, p.children);
});

const KEY_SERVICE = 'com.orot.mobile.database-encryption-key.v1';
const MARKER_SERVICE = 'com.orot.mobile.database-initialization.v1';
const SURVIVING_KEY = 'ab'.repeat(32);
const driver = jest.requireMock('@op-engineering/op-sqlite');
const keychain = jest.requireMock('react-native-keychain');
const files = jest.requireMock('../../backup/nativeBackupMigration');
const openNative = jest.mocked(
  driver.openAppCanonicalDatabase as (mode?: string) => Promise<unknown>,
);
const native = NativeModules as unknown as Record<string, unknown>;
let items: Map<string, { username: string; password: string }>;
let fileState: 'present' | 'missing' | 'partial';
let created: ReturnType<typeof openSqliteTestDatabase> | undefined;

/** The native first-run offer: it creates the file and, on publication,
 * moves the device-only marker from pending to ready, like the factory. */
function firstRunOffer() {
  if (items.get(MARKER_SERVICE)?.password !== 'pending')
    throw 'Canonical first-run marker unavailable';
  created = openSqliteTestDatabase(':memory:');
  fileState = 'present';
  return {
    connection: settledTestConnection(created.database),
    isCurrent: () => true,
    publish: () => {
      items.set(MARKER_SERVICE, { username: 'state', password: 'ready' });
      return true;
    },
    releaseAfterClose: () => true,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  created = undefined;
  fileState = 'missing';
  // What iOS kept after the app was deleted: the key and the ready marker.
  items = new Map([
    [KEY_SERVICE, { username: 'database', password: SURVIVING_KEY }],
    [MARKER_SERVICE, { username: 'state', password: 'ready' }],
  ]);
  AppState.currentState = 'active';
  native.ConversationExecutionModule = {
    protectedDataAvailable: jest.fn(async () => true),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
  native.SettingsManager = { settings: {} };
  keychain.getGenericPassword.mockImplementation(
    async ({ service }: { service: string }) => items.get(service) ?? false,
  );
  keychain.setGenericPassword.mockImplementation(
    async (
      username: string,
      password: string,
      { service }: { service: string },
    ) => {
      items.set(service, { username, password });
      return true;
    },
  );
  files.getDatabaseFileState.mockImplementation(async () => fileState);
  openNative.mockImplementation(async mode =>
    mode === 'first-install' ? firstRunOffer() : null,
  );
});
afterEach(() => created?.close());

/** Opens the system confirmation and presses its destructive button. */
async function confirmStartFresh() {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await act(async () => {
    fireEvent.press(screen.getByTestId('startup-stored-data-start'));
  });
  // The first press only asks; nothing changed yet.
  expect(keychain.setGenericPassword).not.toHaveBeenCalled();
  const buttons = alert.mock.calls[0]?.[2] ?? [];
  await act(async () => {
    buttons.find(b => b.style === 'destructive')?.onPress?.();
  });
}

async function launch() {
  await render(
    <AssistantAppearanceProvider>{null}</AssistantAppearanceProvider>,
  );
  await waitFor(
    () =>
      expect(screen.getByTestId('startup-stored-data-recovery')).toBeTruthy(),
    { timeout: 20_000 },
  );
}

test.each([
  ['a ready marker', 'ready'],
  ['no marker', null],
] as const)(
  'a missing database with a surviving key and %s puts the iCloud restore first',
  async (_, marker) => {
    if (marker === null) items.delete(MARKER_SERVICE);
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await launch();
    expect(screen.queryByText(t('assistantAppearance.loadError'))).toBeNull();
    expect(
      screen.getByText(t('storageRecovery.fileMissing.title')),
    ).toBeTruthy();
    for (const key of [
      'storageRecovery.check.body',
      'storageRecovery.restore.body',
      'storageRecovery.warning',
    ] as const)
      expect(screen.getByText(t(key))).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId('startup-stored-data-restore-guide'));
    });
    expect(open).toHaveBeenCalledWith(ICLOUD_RESTORE_GUIDE_URL);
    expect(screen.getByTestId('startup-recovery-code')).toHaveTextContent(
      /storage-open\/native-open\/DATABASE_FILE_MISSING\/-\/ExistingDatabaseFileMissingError\/[0-9a-f]{8}/,
    );
    // Checking again with the same files stays on this screen, and nothing
    // was created, replaced or removed.
    await act(async () => {
      fireEvent.press(screen.getByTestId('startup-stored-data-check'));
    });
    await waitFor(() =>
      expect(screen.getByTestId('startup-stored-data-recovery')).toBeTruthy(),
    );
    expect(keychain.setGenericPassword).not.toHaveBeenCalled();
    expect(openNative).not.toHaveBeenCalled();
    expect(items.get(KEY_SERVICE)?.password).toBe(SURVIVING_KEY);
  },
);

test('a database that appeared before the confirmation is never replaced', async () => {
  await launch();
  // A restore finished meanwhile: the file is present again.
  fileState = 'present';
  await confirmStartFresh();
  await waitFor(() =>
    expect(
      screen.getByText(t('storageRecovery.startFreshFailed')),
    ).toBeTruthy(),
  );
  expect(keychain.setGenericPassword).not.toHaveBeenCalled();
  expect(items.get(MARKER_SERVICE)?.password).toBe('ready');
  expect(openNative).not.toHaveBeenCalledWith('first-install');
});

test.each([
  [
    'partial',
    'storageRecovery.partial.title',
    'storageRecovery.restore.body',
    (): void => {
      fileState = 'partial';
    },
  ],
  [
    'key-missing',
    'storageRecovery.keyMissing.title',
    'storageRecovery.keyMissing.moved.body',
    (): void => {
      fileState = 'present';
      items.delete(KEY_SERVICE);
    },
  ],
] as const)(
  'a %s store offers checking again but never starting fresh',
  async (_, title, guidance, arrange) => {
    arrange();
    const observers = jest.spyOn(AppState, 'addEventListener');
    await launch();
    expect(screen.getByText(t(title))).toBeTruthy();
    expect(screen.getByText(t(guidance))).toBeTruthy();
    expect(screen.queryByTestId('startup-stored-data-start')).toBeNull();
    // Leaving, locking and returning neither change the screen nor read again.
    const shown = JSON.stringify(screen.toJSON());
    const reads = files.getDatabaseFileState.mock.calls.length;
    for (const phase of [
      'inactive',
      'background',
      'inactive',
      'active',
    ] as const) {
      await act(async () => {
        AppState.currentState = phase;
        for (const [event, listener] of observers.mock.calls)
          if (event === 'change') listener(phase);
      });
      expect(JSON.stringify(screen.toJSON())).toBe(shown);
    }
    expect(files.getDatabaseFileState).toHaveBeenCalledTimes(reads);
    await act(async () => {
      fireEvent.press(screen.getByTestId('startup-stored-data-check'));
    });
    await waitFor(() => expect(screen.getByText(t(title))).toBeTruthy());
    // The existing files were never opened, created over, or given a new key.
    expect(keychain.setGenericPassword).not.toHaveBeenCalled();
    expect(openNative).not.toHaveBeenCalledWith('first-install');
    expect(driver.open).not.toHaveBeenCalled();
    expect(created).toBeUndefined();
  },
);

// Last: a successful open stays cached for the rest of this module.
test('starting fresh needs one confirmation, keeps the key, and opens setup on a new database', async () => {
  await launch();
  await confirmStartFresh();
  // A fresh database starts first-run onboarding from Welcome.
  const start = 'onboarding-welcome-start';
  await waitFor(() => screen.getByTestId(start), { timeout: 20_000 });
  await fireEvent.press(screen.getByTestId(start));
  expect(screen.getByText(t('assistantAppearance.start'))).toBeTruthy();
  // Only the device-only marker was written; the surviving key was reused.
  expect(
    keychain.setGenericPassword.mock.calls.map(
      ([, , options]: [string, string, { service: string }]) => options.service,
    ),
  ).toEqual([MARKER_SERVICE]);
  expect(items.get(KEY_SERVICE)?.password).toBe(SURVIVING_KEY);
  expect(items.get(MARKER_SERVICE)?.password).toBe('ready');
  expect(openNative).toHaveBeenCalledWith('first-install');
  const version = await created!.database.execute('PRAGMA user_version');
  expect(Number(version.rows[0]?.user_version)).toBeGreaterThanOrEqual(22);
});
