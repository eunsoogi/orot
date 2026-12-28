import { states, type State } from './deletedMemoryText';
import { endDuringPause, ends, type End } from './endDuringPause';
import { withSavedMemory } from './savedMemoryFile';

const { copyFileSync } = require('node:fs') as {
  copyFileSync(from: string, to: string): void;
};
const every = Object.keys(states) as State[];
const deletedRecord = 'built on a deleted record';
export const endDuringPauseCases = [
  ...(Object.keys(ends) as End[]).map(end => [deletedRecord, end] as const),
  ...every
    .filter(state => state !== deletedRecord)
    .map(state => [state, 'timed out'] as const),
];

/** A pause first saves its boundary, then how to continue, and then that the
 * request stopped. The request can end at every call between them, and the
 * deletion can come at any time after the request read the memory. */
export const describeEndDuringPause = (
  withSnapshot: boolean,
  cases: typeof endDuringPauseCases,
) =>
  describe.each([withSnapshot])('with a snapshot: %s', snapshot => {
    test.each(cases)(
      'a request that ends while its pause is saved keeps no text: %s, %s',
      (state, end) =>
        withSavedMemory(state, async ({ file, open }) => {
          const run = (deleteAt = 0, endAt = 0) => {
            copyFileSync(file('seed'), file('run'));
            return open('run', database =>
              endDuringPause(database, {
                state,
                snapshot,
                end,
                deleteAt,
                endAt,
              }),
            );
          };
          const { outcome, holding, saving } = await run();
          expect(outcome).toBe('paused');
          expect(saving.length).toBeGreaterThan(5);
          const found: string[] = [];
          let raced = 0;
          for (const endAt of saving)
            for (const deleteAt of new Set([
              holding[0]!,
              saving[0]!,
              endAt,
              endAt + 1,
              Infinity,
            ])) {
              const result = await run(deleteAt, endAt);
              raced += Number(result.raced);
              found.push(
                ...result.left.map(table => `${deleteAt}/${endAt} ${table}`),
              );
            }
          expect(found).toEqual([]);
          expect(raced).toBeGreaterThan(saving.length * 3);
        }),
      240_000,
    );
  });
