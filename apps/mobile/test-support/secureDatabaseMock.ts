import type { RecordRepository, SqlDatabase } from '@orot/storage';

type Port = keyof typeof import('../src/storage/secureDatabase');

/** Some tests rely on an omitted operation being unavailable. Expose only
 * the requested ports, each with a new spy, instead of a permissive default. */
export function secureDatabaseMock<K extends Port>(...ports: K[]) {
  return Object.fromEntries(ports.map(key => [key, jest.fn()])) as Record<
    K,
    jest.Mock
  >;
}

/** A live getter lets the host replace the active database after imports. */
export function recordDatabaseMock(current: () => SqlDatabase | undefined) {
  return {
    openLocalAgentMemoryDatabase: async () => current(),
    openLocalStorage: async () =>
      jest.requireActual('@orot/storage').createRecordRepository(current()),
  };
}

/** The repository in a source check only knows whether an original remains.
 * It does not supply any record values or deleted-reference rows. */
export function sourcePresenceMock(has: (id: string) => boolean = () => true) {
  return {
    openLocalStorage: async () => ({
      listDeletedSourceReferenceIds: async () => [],
      get: async () => null,
      hasStoredRecordId: async (id: string) => has(id),
    }),
  };
}

/** Keep custom record stores lazy so the host can install them after imports. */
export function localStorageMock(read: () => unknown) {
  return { openLocalStorage: async () => read() };
}

/** Keep the current record repository identity live across test owner replacements. */
export function ownedLocalRecordRepositoryMock(
  current: () => RecordRepository,
) {
  return {
    ...localStorageMock(current),
    isCurrentLocalRecordRepository: (candidate: RecordRepository) =>
      candidate === current(),
  };
}

export function overviewStepsMock(readDisplaySteps = jest.fn()) {
  return { readIsolatedOverview: { readDisplaySteps } };
}

type Checkpoint = { value: string };

/** Model the checkpoint writer separately from the display reader so a
 * missing reader remains distinguishable from an unavailable display. */
export function checkpointDatabaseMock(
  read: () => Checkpoint | null = () => null,
  write: (entry: Checkpoint) => void = () => {},
) {
  return {
    openLocalStorage: async () => ({
      getSyncCheckpoint: async () => read(),
      transaction: async (operation: (writer: unknown) => Promise<void>) =>
        operation({
          putSyncCheckpoint: async (entry: Checkpoint) => write(entry),
        }),
    }),
    openLocalAgentMemoryDatabase: async () => ({}),
  };
}

export function unavailableOverviewMock(
  ...args: Parameters<typeof checkpointDatabaseMock>
) {
  return {
    ...checkpointDatabaseMock(...args),
    readIsolatedOverview: jest.fn(async () => 'unavailable'),
  };
}

/** Keep production exports intact for suites that exercise other storage operations. */
export function partialMemoryDatabaseMock() {
  return {
    ...jest.requireActual('../src/storage/secureDatabase'),
    ...secureDatabaseMock(
      'openLocalAgentMemoryDatabase',
      'isCurrentLocalAgentMemoryDatabase',
    ),
  };
}

export function ownedRecordDatabaseMock(
  current: () => SqlDatabase | undefined,
) {
  return {
    ...recordDatabaseMock(current),
    isCurrentLocalAgentMemoryDatabase: (value: SqlDatabase) => {
      const owner = current();
      return !!owner && value === owner;
    },
  };
}

export function retainedSourceDatabaseMock() {
  return {
    ...secureDatabaseMock(
      'isCurrentLocalAgentMemoryDatabase',
      'openLocalAgentMemoryDatabase',
    ),
    ...sourcePresenceMock(),
  };
}

export function emptyMemoryDatabaseMock() {
  return {
    ...secureDatabaseMock('openLocalStorage'),
    openLocalAgentMemoryDatabase: jest.fn(async () => ({})),
  };
}

export function currentOwnerDatabaseMock() {
  return {
    ...secureDatabaseMock('openLocalStorage', 'openLocalAgentMemoryDatabase'),
    isCurrentLocalAgentMemoryDatabase: jest.fn(() => true),
  };
}
