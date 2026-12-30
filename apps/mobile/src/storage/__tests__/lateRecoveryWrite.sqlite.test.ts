import '../../../test-support/mocks/conversationExecution';
import { states, type State } from '../testSupport/deletedMemoryText';
import { timeLimit } from '../testSupport/deletionPositions';
import { textLeftByDeletionAt } from '../testSupport/lateMemoryWrites';
import {
  besidesTheAnswer,
  byTheApp,
  writes,
} from '../testSupport/lateRecoveryWrites';

describe.each(Object.keys(writes))(
  'no deletion around the write of %s leaves the text',
  name => {
    test.each(Object.keys(states) as State[])(
      '%s',
      async state => {
        const swept = await textLeftByDeletionAt(
          state,
          (database, type) => writes[name]!(database, type).catch(String),
          // A preview that is already saved stays, as every saved result does.
          { afterwards: false },
        );
        expect(swept.outcome).toBe('written');
        expect(besidesTheAnswer(swept.left)).toEqual([]);
        expect(besidesTheAnswer(byTheApp(swept.written))).toEqual([]);
        expect(swept.deletions).toBeGreaterThan(10);
      },
      timeLimit(120_000),
    );
  },
);
