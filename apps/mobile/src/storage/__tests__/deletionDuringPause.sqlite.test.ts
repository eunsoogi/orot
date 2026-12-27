import '../../../test-support/mocks/conversationExecution';
import { states, type State } from '../testSupport/deletedMemoryText';
import { describeDeletionDuring } from '../testSupport/lateInstructionWriteSuite';

const every = Object.keys(states) as State[];

describeDeletionDuring('pause', 'paused', every);
