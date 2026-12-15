import type { SqlDatabase } from '@orot/storage';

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
