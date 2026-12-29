import '../../../test-support/mocks/conversationExecution';
import { states, type State } from '../testSupport/deletedMemoryText';
import { describeDeletionDuring } from '../testSupport/lateInstructionWriteSuite';

const every = Object.keys(states) as State[];

// `runningMemoryText` covers a memory built on a deleted or an existing record,
// and `lateInstructionWrite` one copied from a typed note.
describeDeletionDuring('answer', 'result', every.slice(0, 2));
