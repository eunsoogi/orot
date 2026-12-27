import '../../../test-support/mocks/conversationExecution';
import {
  testEndDuringPauseWithoutSource,
  testErasedWithoutSource,
} from '../testSupport/lateWriteWithoutSourceSuite';

testErasedWithoutSource(['answer', 'result', true]);
testEndDuringPauseWithoutSource();
