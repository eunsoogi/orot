import { withdraw } from '../../../storage/testSupport/deletedMemoryText';
import {
  addedQuestion,
  everyRead,
  pastRecord,
  withReviewMemory,
} from '../testSupport/reviewMemoryScene';

// `aiReads` uses the engine that wrote the memory and has stayed open since.
describe.each(['period', 'excerpt'] as const)(
  'an engine that is already open: %s',
  kind => {
    test('returns nothing of a question that was removed', async () => {
      await withReviewMemory(kind, async s => {
        expect(await s.aiReads()).toEqual(everyRead('v0'));
        s.failWrites(true);
        // Without a new memory, no write refreshes the open index either.
        await s.save([addedQuestion]);
        expect(await s.aiReads()).toEqual(everyRead());
        expect(await s.listed()).toEqual([pastRecord('v0')]);
      });
    });

    test('returns nothing of a memory that stopped being readable', async () => {
      await withReviewMemory(kind, async s => {
        expect(await s.aiReads()).toEqual(everyRead('v0'));
        const [memory] = await s.stored();
        await withdraw(s.database, 'withdrawn', memory!.id);
        expect(await s.stored()).toHaveLength(1);
        expect(await s.aiReads()).toEqual(everyRead());
      });
    });
  },
);

test('an open engine returns nothing over a source that was deleted', async () => {
  await withReviewMemory('excerpt', async s => {
    await s.database.execute(
      "INSERT INTO agent_memory_removed_sources VALUES ('source-a')",
    );
    expect(await s.stored()).toHaveLength(1);
    expect(await s.aiReads()).toEqual(everyRead());
  });
});
