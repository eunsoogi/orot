import { installNativeModule } from '../../../test-support/installNativeModule';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import type { syntheticKeychain } from '../../../test-support/keychainMock';
import { open, type DB } from '@op-engineering/op-sqlite';
import {
  createManualHistoryRepository,
  createRecordRepository,
  localConversationMemoryIdPrefix,
  type SqlDatabase,
} from '@orot/storage';
import { AppState } from 'react-native';
import { restoreICloudBackup } from '../../backup/iCloudBackupRestore';
import {
  installed,
  setup as restoreSetup,
} from '../../backup/testSupport/iCloudBackupRestoreTestSupport';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import {
  now,
  readonlyOpen,
  seed,
} from '../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
import { loadRecentSourceMaterial } from '../../routes/recentSourceReader';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { advanceRecentManualIndex } from '../recentManualCatalogIndex';
import { createSecureOverviewReader } from '../secureOverviewReader';
import {
  forgetStoredRecordsSeenDate,
  readStoredRecordsSeenDate,
} from '../storedRecordsSeenDate';

/* The existing screen reads run on a real SQLite file. The native driver's
 * reader handle and the Keychain are simulated. */

const mockOwner: { database?: SqlDatabase; current: boolean } = {
  current: true,
};
jest.mock('../../routes/recentSourceStorage', () => ({
  loadRecentSourceStorage: async () => ({
    openLocalAgentMemoryDatabase: async () => mockOwner.database,
    isCurrentLocalAgentMemoryDatabase: () => mockOwner.current,
  }),
}));
jest.mock('@op-engineering/op-sqlite', () =>
  require('../../../test-support/opSqliteMock').opSqliteMock('synthetic-only'),
);
jest.mock('react-native-keychain', () => {
  const keychain = require('../../../test-support/keychainMock');
  const { items, module } = keychain.syntheticKeychain();
  return { ...module, items };
});
const { items } = jest.requireMock('react-native-keychain') as Pick<
  ReturnType<typeof syntheticKeychain>,
  'items'
>;

const phase = AppState.currentState;
let file: ReturnType<typeof openOpSqliteFileQueue>;
let owner: DB;
let restoreExecution: () => void;

beforeEach(async () => {
  AppState.currentState = 'active';
  restoreExecution = installNativeModule('ConversationExecutionModule', {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    protectedDataAvailable: jest.fn(async () => true),
  });
  file = openOpSqliteFileQueue();
  // Seeds the chart choice and one heart-rate observation.
  await seed(file.database);
  await file.database.execute('DELETE FROM health_observations');
  owner = guardedNativeDatabase(file.database) as unknown as DB;
  await completeCanonicalLocalStorageSetup(
    owner,
    createRecordRepository(owner),
    () => true,
  );
  mockOwner.database = owner;
  mockOwner.current = true;
  jest.mocked(open).mockImplementation(() => {
    const reader = readonlyOpen(file.filename, jest.fn());
    return { ...reader, closeOwnedPhysical: reader.close } as unknown as DB;
  });
  await forgetStoredRecordsSeenDate();
});
afterEach(async () => {
  await file.close();
  restoreExecution();
  AppState.currentState = phase;
});

const request = () => ({
  signal: new AbortController().signal,
  canRetry: async () => true,
  isCurrent: () => true,
});

const reads = {
  async 'At a Glance chart'(mode: 'ordinary' | 'initial' = 'initial') {
    const read = createSecureOverviewReader(
      async () => {},
      () => (mockOwner.current ? owner : null),
      async () => 'synthetic-key',
      'synthetic.sqlite',
    );
    const publish = jest.fn();
    const outcome = await (mode === 'initial' ? read.readInitial : read)(
      now,
      request().signal,
      publish,
    );
    expect(publish).toHaveBeenCalledTimes(outcome === 'published' ? 1 : 0);
  },
  async 'recent recordings and documents'() {
    await loadRecentSourceMaterial(undefined, request());
  },
  async 'recent notes and reports'() {
    let page = await readProtectedRecentMaterialPage(
      { database: owner, isCurrent: () => mockOwner.current },
      undefined,
      request(),
    );
    while (page.kind === 'pending') page = await page.advance();
    page.witness.dispose();
  },
};
type Read = keyof typeof reads;

const add: Record<Read, () => Promise<unknown>> = {
  'At a Glance chart': () => seed(file.database),
  'recent recordings and documents': () =>
    createRecordRepository(owner).put('source_record', {
      sourceKind: 'medical_document',
      id: 'synthetic-document',
      title: 'Synthetic document',
      ingestedAt: '2026-01-14T12:00:00.000Z',
      provenance: { origin: 'imported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    }),
  async 'recent notes and reports'() {
    await createManualHistoryRepository(owner, {
      createId: () => localConversationMemoryIdPrefix + '001',
    }).create({
      kind: 'note',
      title: 'Synthetic note',
      details: 'Synthetic body',
      effectiveDate: { status: 'unknown' },
    });
    let indexed = false;
    while (!indexed)
      await owner.transaction(async tx => {
        indexed = await advanceRecentManualIndex(tx, () => true);
      });
  },
};
const stored = async () => {
  await readStoredRecordsSeenDate();
  return [...items.values()].map(item => item.password);
};

test.each(Object.keys(reads) as Read[])(
  'the %s stores the date only once it returns a stored record',
  async name => {
    // The database is open, set up and read, but holds no record.
    await reads[name]();
    expect(await stored()).toEqual([]);
    await add[name]();
    expect(await stored()).toEqual([]);
    await reads[name]();
    expect(await stored()).toEqual([
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/u),
    ]);
  },
);

test('a read whose database was replaced stores nothing', async () => {
  await add['recent recordings and documents']();
  // The read itself returns its row; the owner changes before it settles.
  mockOwner.database = {
    execute: (...query) => owner.execute(...query),
    async transaction(work) {
      await owner.transaction(work);
      mockOwner.current = false;
    },
  } as SqlDatabase;
  await expect(reads['recent recordings and documents']()).rejects.toThrow();
  expect(await stored()).toEqual([]);
});

test('the chart is delivered unchanged while the Keychain does not answer', async () => {
  await add['At a Glance chart']();
  jest
    .mocked(jest.requireMock('react-native-keychain').getGenericPassword)
    .mockRejectedValueOnce(new Error('locked'));
  await reads['At a Glance chart']('ordinary');
  expect(await stored()).toEqual([]);
});

test.each([
  ['no date', []],
  ['the date from before the loss', ['2026-12-07']],
])(
  'an in-app restore over %s writes nothing until a read returns a restored record',
  async (_, before) => {
    // The Keychain survived the lost container; the backup holds one record.
    for (const password of before)
      items.set('com.orot.mobile.stored-records-seen-date.v1', {
        account: 'date',
        password,
      });
    await add['recent recordings and documents']();
    delete mockOwner.database;
    jest.useFakeTimers({ now: new Date(2026, 11, 22, 9), advanceTimers: true });
    try {
      const { dependencies, native } = restoreSetup();
      // Native code places the restored file; the app opens it as a new owner.
      native.installRestore.mockImplementationOnce(async () => {
        const reopened = { ...file.database };
        owner = guardedNativeDatabase(reopened) as unknown as DB;
        mockOwner.database = owner;
        return installed;
      });
      await expect(
        restoreICloudBackup(
          'synthetic-snapshot',
          { allowsCellularAccess: false },
          dependencies,
        ),
      ).resolves.toEqual(installed);
      expect(mockOwner.database).toBe(owner);
      expect(await stored()).toEqual(before);
      // Opening and setting up the restored database is not a read of records.
      await completeCanonicalLocalStorageSetup(
        owner,
        createRecordRepository(owner),
        () => true,
      );
      expect(await stored()).toEqual(before);
      await reads['recent recordings and documents']();
      expect(await stored()).toEqual(['2026-12-22']);
    } finally {
      jest.useRealTimers();
    }
  },
);
