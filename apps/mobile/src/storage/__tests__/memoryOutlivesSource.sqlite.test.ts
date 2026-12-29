import '../../../test-support/mocks/conversationExecution';
import { launch } from '../testSupport/deletedMemoryText';
import { starts } from '../testSupport/freshStarts';
import {
  listedMemories,
  removals,
  removeSource,
  reviewStates,
  saveMemoriesOver,
  storedMemories,
} from '../testSupport/memoriesOverSources';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));
jest.mock('../secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));

test.each(removals)(
  'reviewed, confirmed and stated memories stay listed with their exact text without their %s',
  async removal => {
    let stored: Awaited<ReturnType<typeof storedMemories>>;
    const expectKept = async (db: Parameters<typeof listedMemories>[0]) => {
      for (let read = 0; read < 3; read++) {
        const rows = await listedMemories(db);
        expect(rows.map(row => row.id).sort()).toEqual(
          [...reviewStates].sort(),
        );
        for (const row of rows)
          expect(row).toMatchObject({
            text: `Synthetic  memory ${row.id}\nsecond line  `,
            unavailableReason: 'source_removed',
            historicalSnapshot: true,
          });
      }
      expect(await storedMemories(db)).toEqual(stored);
    };
    await starts(
      async db => {
        await launch(db);
        await saveMemoriesOver(db, removal);
        stored = await storedMemories(db);
        await removeSource(db, removal);
        await expectKept(db);
      },
      async db => {
        await launch(db);
        await expectKept(db);
      },
    );
  },
);
