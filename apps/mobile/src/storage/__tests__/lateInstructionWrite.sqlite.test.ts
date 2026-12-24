import '../../../test-support/mocks/conversationExecution';
import { answerFromMemory } from '../testSupport/answerFromMemory';
import { states, type State } from '../testSupport/deletedMemoryText';
import { textLeftByDeletionAt } from '../testSupport/lateMemoryWrites';

const every = Object.keys(states) as State[];

test.each([
  'built on an existing record',
  'built on a deleted record',
] as const)(
  'no deletion leaves the text when the instruction came before it: %s',
  async state => {
    const swept = await textLeftByDeletionAt(
      state,
      answerFromMemory('answer'),
      { typed: 'as soon as possible' },
    );
    expect(swept).toMatchObject({ outcome: 'result', left: [], written: [] });
    expect(swept.deletions).toBeGreaterThan(50);
  },
  240_000,
);

/** The last check of the evidence and the write of a bound instruction are
 * separate transactions, so the deletion can come between them. */
describe.each([
  ['answer', 'result'],
  ['pause', 'paused'],
] as const)('no deletion during %s leaves the text', (mode, outcome) => {
  test.each(every)(
    '%s',
    async state => {
      const swept = await textLeftByDeletionAt(state, answerFromMemory(mode));
      expect(swept).toMatchObject({ outcome, left: [], written: [] });
      expect(swept.deletions).toBeGreaterThan(50);
    },
    240_000,
  );
});
