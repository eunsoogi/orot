import { answerFromMemory } from './answerFromMemory';
import { states, type State } from './deletedMemoryText';
import { timeLimit } from './deletionPositions';
import { textLeftByDeletionAt } from './lateMemoryWrites';
import { kept } from './savedMemoryFile';

// Each of these answers takes long, because it runs again for every database
// call. Each test file runs one part, so that they run beside each other.
const every = Object.keys(states) as State[];

/** Its search found the deleted memory too, but the answer did not receive it.
 * A memory on an existing record is left out: its deletion ends every saved
 * context, as each change of a watched record does. */
export function describeContinuedFromAnotherMemory(withSnapshot: boolean) {
  describe.each([withSnapshot])(
    'an answer from another memory continues after its pause, snapshot: %s',
    snapshot => {
      test.each(every.filter(state => state !== 'built on an existing record'))(
        '%s',
        async state => {
          const swept = await textLeftByDeletionAt(
            state,
            answerFromMemory('continue', { reads: kept, snapshot }),
          );
          expect(swept).toMatchObject({
            outcomes: ['result'],
            left: [],
            written: [],
          });
          expect(swept.deletions).toBeGreaterThan(50);
        },
        timeLimit(240_000),
      );
    },
  );
}

/** The deletion makes the continued answer outdated. It ends once instead of
 * waiting again, and the text goes with it (#4448). */
export function describeContinuedFromDeletedMemory(withSnapshot: boolean) {
  describe.each([withSnapshot])(
    'an answer that read the deleted memory ends after it continues, snapshot: %s',
    snapshot => {
      test.each([
        'built on a deleted record',
        'built on an existing record',
      ] as const)(
        '%s',
        async state => {
          const swept = await textLeftByDeletionAt(
            state,
            answerFromMemory('continue', { snapshot }),
          );
          expect(swept).toMatchObject({
            outcome: 'result',
            left: [],
            written: [],
          });
          expect(swept.outcomes).toContain('stale_evidence');
          expect(swept.outcomes).not.toContain('paused');
          expect(swept.deletions).toBeGreaterThan(50);
        },
        timeLimit(240_000),
      );
    },
  );
}
