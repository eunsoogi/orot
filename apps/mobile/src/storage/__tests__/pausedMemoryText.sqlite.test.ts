import '../../../test-support/mocks/conversationExecution';
import { answerFromMemory } from '../testSupport/answerFromMemory';
import { states, type State } from '../testSupport/deletedMemoryText';
import { timeLimit } from '../testSupport/deletionPositions';
import { textLeftByDeletionAt } from '../testSupport/lateMemoryWrites';

const every = Object.keys(states) as State[];

/** `deletionDuringPause` covers a pause that saved how to continue. */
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
  timeLimit(240_000),
);
