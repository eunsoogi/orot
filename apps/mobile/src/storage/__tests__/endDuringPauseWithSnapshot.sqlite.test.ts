import '../../../test-support/mocks/conversationExecution';
import {
  describeEndDuringPause,
  endDuringPauseCases,
} from '../testSupport/endDuringPauseSuite';

// `stateDuringPauseWithSnapshot` covers the other cases.
describeEndDuringPause(true, endDuringPauseCases.slice(0, 6));
