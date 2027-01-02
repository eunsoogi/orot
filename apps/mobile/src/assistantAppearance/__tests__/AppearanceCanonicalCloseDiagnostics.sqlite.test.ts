import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { settledTestConnection } from '../testSupport/settledTestConnection';

/* A failed encrypted open whose native connection cannot confirm closure
 * keeps rethrowing its original failure by design. The opt-in diagnostic
 * must still name the unconfirmed closure over the real secure open path.
 * Synthetic database and settings only. */

afterEach(() => jest.restoreAllMocks());

test('an unconfirmed canonical closure is attributed by the settings load diagnostic', async () => {
  const sql = openSqliteTestDatabase(':memory:');
  await sql.database.execute(
    'CREATE TABLE assistant_appearance (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), value TEXT NOT NULL)',
  );
  await sql.database.execute(
    'INSERT INTO assistant_appearance (singleton, value) VALUES (1, \'{"avatar":"sun","name":null}\')',
  );

  const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  let storeModule!: typeof import('../appearanceStore');
  let attemptModule!: typeof import('../appearanceLoadAttempt');

  try {
    jest.isolateModules(() => {
      jest.doMock('../../storage/officialDatabaseClient', () => ({
        databaseLibraryPath: () => 'synthetic-library',
        isSQLCipher: () => true,
        open: jest.fn(),
        openAppCanonicalDatabase: jest.fn(async () => {
          const connection = settledTestConnection(sql.database);
          return {
            connection,
            isCurrent: () => true,
            publish: () => false,
            releaseAfterClose: () => false,
          };
        }),
      }));
      jest.doMock('../../storage/deviceKeychain', () => ({
        ACCESSIBLE: { WHEN_UNLOCKED: 'u', WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'd' },
        getGenericPassword: jest.fn(async ({ service }: { service: string }) =>
          service.includes('initialization')
            ? { username: 'state', password: 'ready' }
            : { username: 'database', password: 'a'.repeat(64) },
        ),
        setGenericPassword: jest.fn(async () => true),
      }));
      jest.doMock('../../backup/nativeBackupMigration', () => ({
        getDatabaseFileState: jest.fn(async () => 'present'),
        isDatabaseKeyBackupEligible: jest.fn(async () => false),
        migrateDatabaseKeyForBackup: jest.fn(async () => {}),
      }));
      const rn = require('react-native');
      rn.NativeModules.SettingsManager = {
        settings: { OROT_STORAGE_DIAGNOSTICS: 'enabled' },
      };
      rn.NativeModules.ConversationExecutionModule = {
        protectedDataAvailable: jest.fn(async () => true),
        addListener: jest.fn(),
        removeListeners: jest.fn(),
      };
      const secureDb = require('../../storage/secureDatabase');
      const { createAppearanceStore } =
        jest.requireActual('../appearanceStore');
      storeModule = {
        ...jest.requireActual('../appearanceStore'),
        appearanceStore: createAppearanceStore(() =>
          secureDb.openLocalAgentMemoryDatabase(),
        ),
      };
      attemptModule = require('../appearanceLoadAttempt');
    });

    const attempt = attemptModule.observeAppearanceLoadAttempt(false);
    try {
      await storeModule.appearanceStore.load();
    } catch (err) {
      await attempt.settle(err);
    } finally {
      attempt.dispose();
    }

    const appearanceLog = errorSpy.mock.calls.find(
      c => c[0] === 'Assistant settings load failed:',
    );
    expect(String(appearanceLog?.[1])).toContain(
      'code=CANONICAL_CLOSE_UNCONFIRMED',
    );
  } finally {
    sql.close();
  }
});
