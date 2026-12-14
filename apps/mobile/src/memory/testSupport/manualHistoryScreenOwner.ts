import type { SqlDatabase } from '@orot/storage';
import {
  isCurrentLocalAgentMemoryDatabase,
  isCurrentLocalRecordRepository,
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';

/** Stub only secure opening. The production screen adapter still proves both
 * exact owners and runs against the test's real SQLite connection. */
export function mockManualHistoryScreenOwner(
  database: SqlDatabase,
  repository: Awaited<ReturnType<typeof openLocalStorage>>,
) {
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest.mocked(openLocalStorage).mockResolvedValue(repository);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(candidate => candidate === database);
  jest
    .mocked(isCurrentLocalRecordRepository)
    .mockImplementation(candidate => candidate === repository);
}
