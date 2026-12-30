import { answerFromMemory } from './answerFromMemory';
import { timeLimit } from './deletionPositions';
import { endDuringPause } from './endDuringPause';
import { textLeftByDeletionAt } from './lateMemoryWrites';
import { withSavedMemory } from './savedMemoryFile';

const { copyFileSync } = require('node:fs') as {
  copyFileSync(from: string, to: string): void;
};
const state = 'built on an existing record';

/** The source can go at any moment of an answer. The memory stays listed, so what
 * the answer saved is no leak yet. All of it must go when the person deletes the
 * memory. */
export const testErasedWithoutSource = (
  ...cases: (readonly [
    'answer' | 'pause',
    outcome: string,
    snapshot: boolean,
  ])[]
) =>
  test.each(cases)(
    'the person can still erase all text when the source went during %s (%s), snapshot: %s',
    async (mode, outcome, snapshot) => {
      const swept = await textLeftByDeletionAt(
        state,
        answerFromMemory(mode, { snapshot }),
        { sourceOnly: true },
      );
      expect(swept).toMatchObject({ outcome, left: [], written: [] });
      expect(swept.deletions).toBeGreaterThan(50);
    },
    timeLimit(240_000),
  );

/** A paused answer that read the memory continues with it, whether or not the
 * source is still there. It ends once and leaves no text of its own. */
export const testContinuedWithoutSource = (withSnapshot: boolean) =>
  test.each([withSnapshot])(
    'a continued answer ends once when the source of its memory is gone, snapshot: %s',
    async snapshot => {
      let sourceGone = false;
      let continuedWithout = 0;
      const swept = await textLeftByDeletionAt(
        state,
        async (database, type) => {
          sourceGone = false;
          return answerFromMemory('continue', {
            snapshot,
            whilePaused: async () => {
              if (sourceGone) continuedWithout += 1;
            },
          })(database, type);
        },
        {
          sourceOnly: true,
          meanwhile: async () => {
            sourceGone = true;
            return [];
          },
        },
      );
      expect(swept).toMatchObject({ left: [], written: [] });
      // Without its source a memory is not read; one that was read is used.
      expect([...swept.outcomes].sort()).toEqual(['not read', 'result']);
      expect(continuedWithout).toBeGreaterThan(10);
    },
    timeLimit(240_000),
  );

/** Until a pause has named the memories it read, nothing protects its request.
 * That must also hold when the source went first, whenever the person deletes
 * the memory. */
export const testEndDuringPauseWithoutSource = () =>
  test.each([true, false])(
    'a request that ends while its pause is saved without the source keeps no text, snapshot: %s',
    snapshot =>
      withSavedMemory(state, async ({ file, open }) => {
        const run = (sourceGoneAt = 0, deleteAt = 0, endAt = 0) => {
          copyFileSync(file('seed'), file('run'));
          return open('run', database =>
            endDuringPause(database, {
              state,
              snapshot,
              end: 'timed out',
              sourceGoneAt,
              deleteAt,
              endAt,
            }),
          );
        };
        const { outcome, holding, saving } = await run();
        expect(outcome).toBe('paused');
        const found: string[] = [];
        let raced = 0;
        for (const sourceGoneAt of [holding[0]!, saving[0]!])
          for (const endAt of saving)
            for (const deleteAt of [endAt, endAt + 1, Infinity]) {
              const result = await run(sourceGoneAt, deleteAt, endAt);
              raced += Number(result.raced);
              found.push(
                ...result.left.map(
                  table => `${sourceGoneAt}/${deleteAt}/${endAt} ${table}`,
                ),
              );
            }
        expect(found).toEqual([]);
        expect(raced).toBeGreaterThan(saving.length);
      }),
    240_000,
  );
