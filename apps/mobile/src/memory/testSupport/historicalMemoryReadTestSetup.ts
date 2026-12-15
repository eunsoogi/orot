import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/memoryDatabase';
import { resetHistoricalProtectionMock } from './historicalMemoryFixture';
import type { SqlDatabase } from '@orot/storage';
import { readSavedLocalMemoryDatabase } from '../savedLocalMemories';

jest.mock('@orot/agent-memory', () => ({
  ...jest.requireActual('@orot/agent-memory'),
  createAgentMemory: jest.fn(() => {
    throw new Error('Historical read cannot open a model engine.');
  }),
}));
beforeEach(resetHistoricalProtectionMock);

/** Exercise the same list setup as the real Memory surface before selecting the detail. */
export function prepareHistoricalMemoryList(database: SqlDatabase) {
  return readSavedLocalMemoryDatabase(database, () => true);
}
