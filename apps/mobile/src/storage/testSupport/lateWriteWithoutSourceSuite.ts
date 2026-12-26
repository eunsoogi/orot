import { answerFromMemory } from './answerFromMemory';
import { secret } from './deletedMemoryText';
import { timeLimit } from './deletionPositions';
import { endDuringPause } from './endDuringPause';
import { textLeftByDeletionAt } from './lateMemoryWrites';
import { withSavedMemory } from './savedMemoryFile';

const { copyFileSync } = require('node:fs') as {
  copyFileSync(from: string, to: string): void;
};
const state = 'built on an existing record';

/** The source can go between the last check of the evidence and a write. The
 * memory stays listed, so what an answer saved before is no leak yet. Nothing new
 * may be saved, and all of it must go when the person deletes the memory. */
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

/** A paused answer that read the memory ends once when it continues without the
 * source. It neither waits again nor sends the memory. */
export const testContinuedWithoutSource = (withSnapshot: boolean) =>
  test.each([withSnapshot])(
    'a continued answer gives the model no memory whose source is gone, snapshot: %s',
    async snapshot => {
      let sent: string[] = [];
      let sentBefore: number | undefined;
      let withSource = 0;
      let continuedWithout = 0;
      const withoutSource: string[] = [];
      const swept = await textLeftByDeletionAt(
        state,
        async (database, type) => {
          sent = [];
          sentBefore = undefined;
          const outcome = await answerFromMemory('continue', {
            snapshot,
            sent,
            whilePaused: async () => {
              if (sentBefore !== undefined) continuedWithout += 1;
            },
          })(database, type);
          withSource += sent
            .slice(0, sentBefore)
            .filter(input => input.includes(secret)).length;
          if (sentBefore !== undefined)
            withoutSource.push(
              ...sent.slice(sentBefore).filter(input => input.includes(secret)),
            );
          return outcome;
        },
        {
          sourceOnly: true,
          meanwhile: async () => {
            sentBefore = sent.length;
            return [];
          },
        },
      );
      expect(swept).toMatchObject({ outcome: 'result', left: [], written: [] });
      expect(swept.outcomes).toContain('stale_evidence');
      expect(swept.outcomes).not.toContain('paused');
      // The model does get the memory while its source exists.
      expect(withSource).toBeGreaterThan(0);
      expect(withoutSource).toEqual([]);
      expect(continuedWithout).toBeGreaterThan(10);
    },
    timeLimit(240_000),
  );

/** Until a pause has named the memories it read, nothing protects its request.
 * That must also hold when the source went first and the snapshot was refused
 * for it, whenever the person deletes the memory. */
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
