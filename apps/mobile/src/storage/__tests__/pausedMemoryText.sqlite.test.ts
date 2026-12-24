import '../../../test-support/mocks/conversationExecution';
import { answerFromMemory } from '../testSupport/answerFromMemory';
import { states, type State } from '../testSupport/deletedMemoryText';
import { textLeftByDeletionAt } from '../testSupport/lateMemoryWrites';
import { kept } from '../testSupport/savedMemoryFile';

const every = Object.keys(states) as State[];

/** `lateInstructionWrite` covers a pause that saved how to continue. */
test.each(every)(
  'a paused answer that could not save how to continue keeps no text: %s',
  async state => {
    const swept = await textLeftByDeletionAt(
      state,
      answerFromMemory('pause', { snapshot: false }),
    );
    expect(swept).toMatchObject({ outcome: 'paused', left: [], written: [] });
    expect(swept.deletions).toBeGreaterThan(50);
  },
  240_000,
);

/** Its search found the deleted memory too, but the answer did not receive it.
 * A memory on an existing record is left out: its deletion ends every saved
 * context, as each change of a watched record does. */
describe.each([true, false])(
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
      240_000,
    );
  },
);

/** The deletion makes the continued answer outdated. It ends once instead of
 * waiting again, and the text goes with it (#4448). */
describe.each([true, false])(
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
      240_000,
    );
  },
);
