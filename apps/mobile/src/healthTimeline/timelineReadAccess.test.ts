import {
  createRecordRepository,
  runMigrations,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { appointment } from '../../../../packages/storage/__tests__/localQueryTestSupport';
import { openSqliteTestDatabase } from '../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  readTimelinePage,
  readTimelineRecord,
  timelinePageSize,
} from './healthTimelineRecords';
import { attachProtectedReadEpoch } from '../storage/protectedReadLease';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../storage/secureDatabase';
import {
  readProtectedTimeline,
  TimelineReadRetired,
} from './timelineReadAccess';

jest.mock('../storage/secureDatabase', () => ({
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));

const owner: SqlDatabase = {
  execute: jest.fn(),
  transaction: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(owner);
  jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(true);
  attachProtectedReadEpoch(owner, {
    ownerIdentity: {},
    active: 0,
    mutation: 0,
    workoutMutation: 0,
    pendingWorkoutMetadata: 0,
    pending: 0,
    dirtyTransactions: 0,
  });
});

test('a real storage open failure stays a read failure and dispatches nothing', async () => {
  jest
    .mocked(openLocalAgentMemoryDatabase)
    .mockRejectedValueOnce(new Error('Synthetic protected file unavailable'));
  const read = jest.fn();
  await expect(readProtectedTimeline(read)).rejects.toThrow(
    'Synthetic protected file unavailable',
  );
  expect(read).not.toHaveBeenCalled();
});

test('the read asks no app-side protection witness', async () => {
  await expect(
    readProtectedTimeline(async sql => {
      await sql.execute('SELECT 1');
      return 'synthetic';
    }),
  ).resolves.toBe('synthetic');
  expect(openLocalAgentMemoryDatabase).toHaveBeenCalledTimes(1);
});

test('a retired owner cannot publish results even after the read finishes', async () => {
  await expect(
    readProtectedTimeline(async sql => {
      await sql.execute('SELECT 1');
      expect(owner.execute).toHaveBeenCalledWith('SELECT 1', undefined);
      jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(false);
      return ['synthetic'];
    }),
  ).rejects.toThrow('The local read was superseded.');
});

test('pagination and detail cannot acquire a replacement store with the same ID', async () => {
  const old = openSqliteTestDatabase(':memory:');
  const next = openSqliteTestDatabase(':memory:');
  try {
    for (const [database, name] of [
      [old.database, 'Store A'],
      [next.database, 'Store B'],
    ] as const) {
      await runMigrations(database);
      attachProtectedReadEpoch(database, {
        ownerIdentity: {},
        active: 0,
        mutation: 0,
        workoutMutation: 0,
        pendingWorkoutMetadata: 0,
        pending: 0,
        dirtyTransactions: 0,
      });
      await createRecordRepository(database).put('appointment', {
        ...appointment('shared-id', '2026-10-05T00:00:00Z', 'completed', false),
        clinicLabel: name,
      });
    }
    const oldRepository = createRecordRepository(old.database);
    for (let index = 0; index < timelinePageSize; index++)
      await oldRepository.put('appointment', {
        ...appointment(
          'older-' + index,
          '2026-10-04T00:00:00Z',
          'completed',
          false,
        ),
        clinicLabel: 'Store A older',
      });
    let currentOwner = old.database;
    jest
      .mocked(openLocalAgentMemoryDatabase)
      .mockImplementation(async () => currentOwner);
    jest
      .mocked(isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(value => value === currentOwner);
    const session = {};
    const query = {
      kind: 'appointment' as const,
      calendarAllowed: false,
      range: {
        from: '2026-10-01T00:00:00Z',
        to: '2026-10-10T00:00:00Z',
      },
    };
    const initial = await readProtectedTimeline(
      sql => readTimelinePage(sql, query),
      session,
    );
    expect(initial.records[0]).toMatchObject({
      record: { clinicLabel: 'Store A' },
    });
    expect(initial.next).toBeDefined();
    currentOwner = next.database;
    const detail = jest.fn((sql: SqlExecutor) =>
      readTimelineRecord(sql, { kind: 'appointment', id: 'shared-id' }, false),
    );
    const more = jest.fn((sql: SqlExecutor) =>
      readTimelinePage(sql, query, initial.next),
    );
    await expect(readProtectedTimeline(more, session)).rejects.toBeInstanceOf(
      TimelineReadRetired,
    );
    await expect(readProtectedTimeline(detail, session)).rejects.toBeInstanceOf(
      TimelineReadRetired,
    );
    expect(more).not.toHaveBeenCalled();
    expect(detail).not.toHaveBeenCalled();
    expect(openLocalAgentMemoryDatabase).toHaveBeenCalledTimes(1);
    await expect(readProtectedTimeline(detail)).resolves.toMatchObject({
      record: { clinicLabel: 'Store B' },
    });
  } finally {
    next.close();
    old.close();
  }
});
