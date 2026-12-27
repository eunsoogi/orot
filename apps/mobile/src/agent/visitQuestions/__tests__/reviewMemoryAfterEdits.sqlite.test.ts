import { createAgentMemory } from '@orot/agent-memory';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import {
  deleteMemory,
  launch,
} from '../../../storage/testSupport/deletedMemoryText';
import {
  addedQuestion,
  edited,
  everyRead,
  listedMemories,
  pastRecord,
  questionKinds,
  usable,
  withReviewMemory,
  wording,
} from '../testSupport/reviewMemoryScene';

const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const byText = (rows: { text: string; usable: boolean }[]) =>
  [...rows].sort(
    (a, b) =>
      a.text.localeCompare(b.text) || Number(a.usable) - Number(b.usable),
  );
const afterThree = [...['v0', 'v1', 'v2'].map(pastRecord), usable('v3')];

describe.each(questionKinds)('a saved question: %s', kind => {
  test('keeps each earlier memory after an edit, and AI reads only the last', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'review-memory-'));
    const path = join(directory, 'records.sqlite');
    try {
      await withReviewMemory(
        kind,
        async s => {
          expect(await s.aiReads()).toEqual(everyRead('v0'));
          const first = await s.stored();
          const captured = [await s.capture()];
          for (const n of [1, 2, 3]) {
            const saved = await s.save(edited(await s.reopen(), n));
            expect(saved.memoryStatus).toBe('saved');
            expect(await s.aiReads()).toEqual(everyRead(`v${n}`));
            for (const earlier of captured) {
              expect(earlier.items).toHaveLength(1);
              expect(await s.reusable(earlier)).toBe(false);
            }
            captured.push(await s.capture());
          }
          expect(byText(await s.listed())).toEqual(afterThree);
          // The earlier rows are kept as they were, not rewritten.
          expect((await s.stored())[0]).toEqual(first[0]);
          expect((await s.stored()).map(row => row.text)).toEqual(
            [0, 1, 2, 3].map(n => expect.stringContaining(wording(n))),
          );
        },
        path,
      );

      // The same after the app was closed and opened again.
      const again = openSqliteTestDatabase(path);
      try {
        await launch(again.database);
        expect(byText(await listedMemories(again.database))).toEqual(
          afterThree,
        );
        const memory = await createAgentMemory({
          embedder: {
            embed: async (list: string[]) =>
              list.map(() => Float32Array.from([1, 0, 0])),
          },
          storage: new SqlCipherAgentMemoryStorage(again.database),
        });
        expect((await memory.recall('질문')).map(hit => hit.text)).toEqual([
          expect.stringContaining(wording(3)),
        ]);
        await memory.close();
      } finally {
        again.close();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('adds no row while the text of the memory stays the same', async () => {
    await withReviewMemory(kind, async s => {
      const before = await s.stored();
      const captured = await s.capture();
      expect((await s.save(await s.reopen())).memoryStatus).toBe('saved');
      for (const change of [
        { rationale: '고친 합성 이유예요.' },
        { priority: 'important' as const },
      ]) {
        const saved = await s.save(edited(await s.reopen(), change));
        expect(saved.memoryStatus).toBe('saved');
        expect(saved.questions[0]).toMatchObject(change);
      }
      expect(await s.stored()).toEqual(before);
      expect(await s.listed()).toEqual([usable('v0')]);
      expect(await s.aiReads()).toEqual(everyRead('v0'));
      expect(await s.reusable(captured)).toBe(true);

      // It is still bound to the question: the next edit retires it.
      await s.save(edited(await s.reopen(), 1));
      expect(await s.aiReads()).toEqual(everyRead('v1'));
      expect(byText(await s.listed())).toEqual([
        pastRecord('v0'),
        usable('v1'),
      ]);
    });
  });

  test('keeps a second record of a text that the person returns to', async () => {
    await withReviewMemory(kind, async s => {
      await s.save(edited(await s.reopen(), 1));
      await s.save(edited(await s.reopen(), 0));
      expect(byText(await s.listed())).toEqual(
        byText([pastRecord('v0'), usable('v0'), pastRecord('v1')]),
      );
      expect(await s.aiReads()).toEqual(everyRead('v0'));
    });
  });

  test('has every saved question in the memory, also one added beside it', async () => {
    await withReviewMemory(kind, async s => {
      const [before] = await s.questionRows();
      const saved = await s.save([...(await s.reopen()), addedQuestion]);
      expect(saved.memoryStatus).toBe('saved');
      expect(await s.aiReads()).toEqual(everyRead('v0,v4'));
      expect(byText(await s.listed())).toEqual([
        pastRecord('v0'),
        usable('v0,v4'),
      ]);
      // The memory step leaves the saved questions alone.
      expect(await s.questionRows()).toContainEqual(before);
    });
  });
});

test.each(questionKinds)(
  'memories that piled up in earlier versions stay listed and unread: %s',
  async kind => {
    await withReviewMemory(kind, async s => {
      for (const n of [1, 2, 3]) await s.saveAsBefore(n);
      const piled = await s.stored();
      const listed = await s.listed();
      // Those versions replaced the memory of a question without a period.
      expect(piled).toHaveLength(kind === 'period' ? 4 : 1);
      await launch(s.database);
      expect(await s.stored()).toEqual(piled);
      expect(await s.listed()).toEqual(listed);
      expect(listed.filter(row => row.usable)).toEqual([usable('v3')]);
      expect(await s.aiReads()).toEqual(everyRead('v3'));

      await s.save(edited(await s.reopen(), 4));
      expect((await s.stored()).slice(0, piled.length)).toEqual(piled);
      expect(await s.stored()).toHaveLength(piled.length + 1);
      expect(await s.listed()).toEqual(
        expect.arrayContaining([
          ...listed.map(row => pastRecord(row.text)),
          usable('v4'),
        ]),
      );
      expect(await s.aiReads()).toEqual(everyRead('v4'));
    });
  },
);

test.each(questionKinds)(
  'a memory that the person deleted stays deleted: %s',
  async kind => {
    await withReviewMemory(kind, async s => {
      await s.save(edited(await s.reopen(), 1));
      const [first] = await s.stored();
      await deleteMemory(s.database, first!.id);
      await s.save(edited(await s.reopen(), 2));
      await launch(s.database);
      expect(JSON.stringify(await s.stored())).not.toContain(wording(0));
      expect(byText(await s.listed())).toEqual([
        pastRecord('v1'),
        usable('v2'),
      ]);
    });
  },
);

test('open lists learn that a memory was retired although none was written', async () => {
  await withReviewMemory('no citation', async s => {
    const retired = jest.fn();
    await s.save(await s.reopen(), retired);
    expect(retired).not.toHaveBeenCalled();
    s.failWrites(true);
    await s.save(edited(await s.reopen(), 1), retired);
    expect(retired).toHaveBeenCalledTimes(1);
  });
});
