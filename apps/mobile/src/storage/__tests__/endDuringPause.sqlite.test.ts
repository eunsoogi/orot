import '../../../test-support/mocks/conversationExecution';
import { answerFromMemory } from '../testSupport/answerFromMemory';
import { states, type State } from '../testSupport/deletedMemoryText';
import { endDuringPause, ends, type End } from '../testSupport/endDuringPause';
import { rowsOf } from '../testSupport/recoveryOfMemory';
import { kept, withSavedMemory } from '../testSupport/savedMemoryFile';

const { copyFileSync } = require('node:fs') as {
  copyFileSync(from: string, to: string): void;
};
const every = Object.keys(states) as State[];
const deletedRecord = 'built on a deleted record';
const cases = [
  ...(Object.keys(ends) as End[]).map(end => [deletedRecord, end] as const),
  ...every
    .filter(state => state !== deletedRecord)
    .map(state => [state, 'timed out'] as const),
];

/** A pause first saves its boundary, then how to continue, and then that the
 * request stopped. The request can end at every call between them, and the
 * deletion can come at any time after the request read the memory. */
describe.each([true, false])('with a snapshot: %s', snapshot => {
  test.each(cases)(
    'a request that ends while its pause is saved keeps no text: %s, %s',
    (state, end) =>
      withSavedMemory(state, async ({ file, open }) => {
        const run = (deleteAt = 0, endAt = 0) => {
          copyFileSync(file('seed'), file('run'));
          return open('run', database =>
            endDuringPause(database, { state, snapshot, end, deleteAt, endAt }),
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

test.each([true, false])(
  'another paused request keeps its rows and continues, snapshot: %s',
  snapshot =>
    withSavedMemory(deletedRecord, async ({ file, open }) => {
      const run = async (deleteAt = 0, endAt = 0) => {
        copyFileSync(file('seed'), file('run'));
        let result: Awaited<ReturnType<typeof endDuringPause>> | undefined;
        const outcome = await open('run', database =>
          answerFromMemory('continue', {
            reads: kept,
            snapshot,
            owner: {
              requestId: 'other',
              sessionId: 'other',
              sessionVersion: 0,
            },
            whilePaused: async () => {
              const paused = await rowsOf(database, 'other');
              result = await endDuringPause(database, {
                state: deletedRecord,
                snapshot,
                deleteAt,
                endAt,
              });
              expect(await rowsOf(database, 'other')).toEqual(paused);
            },
          })(database, () => {}),
        );
        expect(outcome).toBe('result');
        return result!;
      };
      const { saving } = await run();
      expect(saving.length).toBeGreaterThan(5);
      // Without the refused snapshot the pause can finish before a late end.
      let raced = 0;
      for (const endAt of saving) {
        const result = await run(saving[0], endAt);
        raced += Number(result.raced);
        expect(result.left).toEqual([]);
      }
      expect(raced).toBeGreaterThan(5);
    }),
  240_000,
);
