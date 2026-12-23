import type { SqlDatabase } from '@orot/storage';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { readSavedLocalMemoryDatabase } from '../../../memory/savedLocalMemories';
import {
  memoryKindsIn,
  openStoredMemoryKinds,
} from '../../../memory/testSupport/storedMemoryKinds';
import {
  callMemoryTool,
  memoryLookupPurposeNames,
  memoryLookupPurposes,
} from '../testSupport/modelMemoryLookups';

let mockDatabase: SqlDatabase | undefined;
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').ownedRecordDatabaseMock(
    () => mockDatabase,
  ),
);
jest.mock('../../../rag/localE5NativeBackend', () => ({
  localE5NativeBackend:
    require('../../../memory/testSupport/storedMemoryKinds').statementFirstEmbedding(),
}));
const own = (database: SqlDatabase | undefined) => {
  mockDatabase = database;
};

test.each(memoryLookupPurposeNames)(
  '%s looks up health history and reviewed questions, never a statement',
  async purpose => {
    const f = await openStoredMemoryKinds(own);
    try {
      const before = await f.stored();
      const every = ['statement', 'history', 'question'];
      expect(memoryKindsIn(before)).toEqual(every);
      const batch = await callMemoryTool(
        (await memoryLookupPurposes[purpose]()).tools,
        appDataReads.memory,
      );
      expect(batch.items).toHaveLength(2);
      expect(memoryKindsIn(batch)).toEqual(['history', 'question']);
      // Leaving a statement out is not reported as a missing source.
      expect(batch.coverage).toMatchObject([
        { returnedCount: 2, truncated: false },
      ]);
      expect(JSON.stringify(batch.coverage)).not.toMatch(/사용할 수 없|제외/u);
      expect(await f.stored()).toEqual(before);
      const screen = await readSavedLocalMemoryDatabase(f.database, () => true);
      expect(memoryKindsIn(screen)).toEqual(every);
    } finally {
      await f.close();
    }
  },
);

test.each(memoryLookupPurposeNames)(
  '%s still returns the allowed memories when closer statements exceed the limit',
  async purpose => {
    const f = await openStoredMemoryKinds(own, 14);
    try {
      const batch = await callMemoryTool(
        (await memoryLookupPurposes[purpose]()).tools,
        appDataReads.memory,
        undefined,
        2,
      );
      expect(batch.items).toHaveLength(2);
      expect(memoryKindsIn(batch)).toEqual(['history', 'question']);
    } finally {
      await f.close();
    }
  },
);
