import '../../../test-support/mocks/conversationExecution';
import { timeLimit } from '../testSupport/deletionPositions';
import { textLeftByDeletionAt } from '../testSupport/lateMemoryWrites';
import {
  besidesTheAnswer,
  byTheApp,
  writes,
} from '../testSupport/lateRecoveryWrites';

test.each(Object.keys(writes))(
  'the person can still erase all text when the source went around the write of %s',
  async name => {
    const swept = await textLeftByDeletionAt(
      'built on an existing record',
      (database, type) => writes[name]!(database, type).catch(String),
      { afterwards: false, sourceOnly: true },
    );
    expect(swept.outcome).toBe('written');
    expect(besidesTheAnswer(swept.left)).toEqual([]);
    expect(besidesTheAnswer(byTheApp(swept.written))).toEqual([]);
    expect(swept.deletions).toBeGreaterThan(10);
  },
  timeLimit(120_000),
);
