import '../../../test-support/mocks/conversationExecution';
import { answerFromMemory } from '../testSupport/answerFromMemory';
import { states, type State } from '../testSupport/deletedMemoryText';
import { timeLimit } from '../testSupport/deletionPositions';
import { describeDeletionDuring } from '../testSupport/lateInstructionWriteSuite';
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
  timeLimit(240_000),
);

// `deletionDuringAnswer` and `runningMemoryText` cover the other states.
describeDeletionDuring('answer', 'result', every.slice(4));
