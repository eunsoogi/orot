import '../../../test-support/mocks/conversationExecution';
import { answerFromMemory } from '../testSupport/answerFromMemory';
import { endDuringPause } from '../testSupport/endDuringPause';
import {
  describeEndDuringPause,
  endDuringPauseCases,
} from '../testSupport/endDuringPauseSuite';
import { rowsOf } from '../testSupport/recoveryOfMemory';
import { kept, withSavedMemory } from '../testSupport/savedMemoryFile';

const { copyFileSync } = require('node:fs') as {
  copyFileSync(from: string, to: string): void;
};
const deletedRecord = 'built on a deleted record';

describeEndDuringPause(false, endDuringPauseCases);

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
