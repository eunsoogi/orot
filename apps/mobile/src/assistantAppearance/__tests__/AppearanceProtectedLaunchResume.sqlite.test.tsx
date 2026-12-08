import { act, render, screen, waitFor } from '@testing-library/react-native';
import {
  AppState,
  DeviceEventEmitter,
  NativeModules,
  type AppStateStatus,
} from 'react-native';
import type { DB } from '@op-engineering/op-sqlite';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { NativeSettledTransaction } from '../../storage/nativeTransactionSettlement';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import {
  AssistantAppearanceProvider,
  useAssistantAppearance,
} from '../AssistantAppearanceProvider';

/* A cold launch that iOS starts while the device is locked, or that loses
 * protection during startup, must not leave the assistant settings recovery
 * screen once the user unlocks and opens the app. The real secure storage
 * open, canonical startup, migrations and settings read run over a synthetic
 * SQLite database that already holds a saved assistant setting; only the
 * native driver, Keychain and protection notifications are simulated. No
 * stored row is reset or rewritten. */

jest.setTimeout(60_000);
// The real store over the real secure open; Jest cannot run the production
// module's lazy dynamic import, so only that indirection is replaced.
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
  setGenericPassword: jest.fn(async () => true),
}));
jest.mock('../../backup/nativeBackupMigration', () => ({
  getDatabaseFileState: jest.fn(async () => 'present'),
  isDatabaseKeyBackupEligible: jest.fn(async () => false),
  migrateDatabaseKeyForBackup: jest.fn(async () => {}),
}));
jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock(
  '../../layout/SafeAreaLayout',
  () =>
    ({ children }: never) =>
      children,
);

const driver = jest.requireMock('@op-engineering/op-sqlite');
const keychain = jest.requireMock('react-native-keychain');
const openNative = jest.mocked(
  driver.openAppCanonicalDatabase as () => Promise<unknown>,
);
const native = NativeModules as unknown as Record<string, unknown>;
const sql = openSqliteTestDatabase(':memory:');
let locked = true;

function Content() {
  const appearance = useAssistantAppearance();
  return <AppText>{`main:${appearance?.value.avatar}`}</AppText>;
}

/** The native factory offer over the one persistent synthetic database. */
function offer() {
  const connection = {
    ...sql.database,
    closeOwnedPhysical: jest.fn(async () => {}),
    selectOwnedTransactions() {},
    async transactionWithSettlement(
      operation: Parameters<NativeSettledTransaction>[0],
      observe: Parameters<NativeSettledTransaction>[1],
    ) {
      await sql.database.transaction(tx =>
        operation({
          ...tx,
          async execute(query, params) {
            const result = await tx.execute(query, params);
            if (
              query.includes('RETURNING 1 AS advanced') &&
              result.rowsAffected === 1
            )
              return { ...result, rows: [{ advanced: 1 }] };
            return result;
          },
        }),
      );
      observe('committed');
    },
  } as unknown as DB;
  return {
    connection,
    isCurrent: () => true,
    publish: () => true,
    releaseAfterClose: () => true,
  };
}

async function enter(phase: AppStateStatus, available: boolean) {
  await act(async () => {
    locked = !available;
    AppState.currentState = phase;
    DeviceEventEmitter.emit('ConversationExecutionChanged', {
      kind: 'protectedData',
      available,
    });
    lifecycle.forEach(listener => listener(phase));
  });
}

let lifecycle: ((phase: AppStateStatus) => void)[] = [];
const storedRow = () =>
  sql.database.execute(
    'SELECT value FROM assistant_appearance WHERE singleton = 1',
  );

beforeAll(async () => {
  // The setting saved by an earlier launch, in the stored JSON form.
  await sql.database.execute(
    'CREATE TABLE assistant_appearance (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), value TEXT NOT NULL)',
  );
  await sql.database.execute(
    'INSERT INTO assistant_appearance (singleton, value) VALUES (1, \'{"avatar":"sun","name":null}\')',
  );
});
afterAll(() => sql.close());

beforeEach(() => {
  lifecycle = [];
  jest.mocked(AppState.addEventListener).mockImplementation((_, listener) => {
    lifecycle.push(listener);
    return {
      remove: () => {
        lifecycle = lifecycle.filter(entry => entry !== listener);
      },
    };
  });
  native.ConversationExecutionModule = {
    protectedDataAvailable: jest.fn(async () => !locked),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
  native.SettingsManager = { settings: {} };
  // The data-protected Keychain item refuses while the device is locked.
  keychain.getGenericPassword.mockImplementation(
    async ({ service }: { service: string }) => {
      if (locked) throw Object.assign(new Error('locked'), { code: '-25308' });
      return service.includes('initialization')
        ? { username: 'state', password: 'ready' }
        : { username: 'database', password: 'a'.repeat(64) };
    },
  );
  // With the protection epoch closed the native factory declines (null), so
  // the generic opener runs and meets the locked Keychain.
  openNative.mockImplementation(async () => (locked ? undefined : offer()));
});

test('a launch while locked keeps the splash and opens the saved settings after unlock', async () => {
  locked = true;
  AppState.currentState = 'background';
  const before = await storedRow();
  await render(
    <AssistantAppearanceProvider>
      <Content />
    </AssistantAppearanceProvider>,
  );
  await waitFor(() => expect(keychain.getGenericPassword).toHaveBeenCalled(), {
    timeout: 20_000,
  });
  // Let the refused open and the settings read settle.
  await act(() => new Promise(done => setTimeout(done, 200)));
  // No settings failure is claimed for a read that iOS withheld.
  expect(screen.queryByText(t('assistantAppearance.loadError'))).toBeNull();
  expect(screen.getByTestId('startup-surface')).toBeTruthy();
  // Unlocking alone does not start a read while the scene is in the background.
  await enter('background', true);
  expect(screen.queryByText('main:sun')).toBeNull();
  await enter('active', true);
  await waitFor(() => expect(screen.getByText('main:sun')).toBeTruthy(), {
    timeout: 20_000,
  });
  expect(screen.queryByText(t('assistantAppearance.loadError'))).toBeNull();
  expect(await storedRow()).toEqual(before);
});
