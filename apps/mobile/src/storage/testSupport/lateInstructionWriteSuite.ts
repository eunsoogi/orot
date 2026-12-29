import { answerFromMemory } from './answerFromMemory';
import type { State } from './deletedMemoryText';
import { timeLimit } from './deletionPositions';
import { textLeftByDeletionAt } from './lateMemoryWrites';

/** The last check of the evidence and the write of a bound instruction are
 * separate transactions, so the deletion can come between them. */
export const describeDeletionDuring = (
  during: 'answer' | 'pause',
  end: string,
  states: readonly State[],
) =>
  describe.each([[during, end]] as const)(
    'no deletion during %s leaves the text',
    (mode, outcome) => {
      test.each(states)(
        '%s',
        async state => {
          const swept = await textLeftByDeletionAt(
            state,
            answerFromMemory(mode),
          );
          expect(swept).toMatchObject({ outcome, left: [], written: [] });
          expect(swept.deletions).toBeGreaterThan(50);
        },
        timeLimit(240_000),
      );
    },
  );
