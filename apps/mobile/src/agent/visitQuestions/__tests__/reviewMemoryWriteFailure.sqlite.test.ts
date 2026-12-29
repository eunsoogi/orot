import {
  edited,
  everyRead,
  pastRecord,
  questionKinds,
  usable,
  withReviewMemory,
} from '../testSupport/reviewMemoryScene';

test.each(questionKinds)(
  'an edit whose new memory cannot be written leaves nothing for AI to read: %s',
  async kind => {
    await withReviewMemory(kind, async s => {
      const captured = await s.capture();
      s.failWrites(true);
      const saved = await s.save(edited(await s.reopen(), 1));
      expect(saved.memoryStatus).toBe('retry_required');
      expect(saved.questions).toHaveLength(1);
      expect(await s.aiReads()).toEqual(everyRead());
      expect(await s.reusable(captured)).toBe(false);
      expect(await s.listed()).toEqual([pastRecord('v0')]);

      // Saving again can succeed, as the notice says.
      s.failWrites(false);
      const again = await s.save(await s.reopen());
      expect(again.memoryStatus).toBe('saved');
      expect(await s.aiReads()).toEqual(everyRead('v1'));
      expect(await s.listed()).toEqual(
        expect.arrayContaining([pastRecord('v0'), usable('v1')]),
      );
    });
  },
);

test.each(questionKinds)(
  'a save that changes no text needs no memory write: %s',
  async kind => {
    await withReviewMemory(kind, async s => {
      s.failWrites(true);
      const saved = await s.save(
        edited(await s.reopen(), { rationale: '고친 합성 이유예요.' }),
      );
      expect(saved.memoryStatus).toBe('saved');
      expect(await s.aiReads()).toEqual(everyRead('v0'));
    });
  },
);

test('a memory row that cannot be read does not stop the save', async () => {
  await withReviewMemory('no citation', async s => {
    await s.database.execute(
      "INSERT INTO agent_memory_records(id, record_json) SELECT 'damaged', json_remove(record_json, '$.vector') FROM agent_memory_records LIMIT 1",
    );
    const saved = await s.save(edited(await s.reopen(), 1));
    expect(saved.questions[0]?.questionText).toContain('나판');
  });
});
