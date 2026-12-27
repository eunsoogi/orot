import '../../../test-support/mocks/conversationExecution';
import {
  describeEndDuringPause,
  endDuringPauseCases,
} from '../testSupport/endDuringPauseSuite';

// `endDuringPauseWithSnapshot` covers the other cases.
describeEndDuringPause(true, endDuringPauseCases.slice(6));
