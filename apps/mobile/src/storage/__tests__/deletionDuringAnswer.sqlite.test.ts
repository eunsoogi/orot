import '../../../test-support/mocks/conversationExecution';
import { states, type State } from '../testSupport/deletedMemoryText';
import { describeDeletionDuring } from '../testSupport/lateInstructionWriteSuite';

const every = Object.keys(states) as State[];

// `lateInstructionWrite` covers the other states.
describeDeletionDuring('answer', 'result', every.slice(0, 3));
