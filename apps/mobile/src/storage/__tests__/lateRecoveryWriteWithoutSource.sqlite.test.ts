import '../../../test-support/mocks/conversationExecution';
import { textLeftByDeletionAt } from '../testSupport/lateMemoryWrites';
import { byTheApp, writes } from '../testSupport/lateRecoveryWrites';

test.each(Object.keys(writes))(
  'the person can still erase all text when the source went around the write of %s',
  async name => {
    const swept = await textLeftByDeletionAt(
      'built on an existing record',
      (database, type) => writes[name]!(database, type).catch(String),
      { afterwards: false, sourceOnly: true },
    );
    expect(swept).toMatchObject({ outcome: 'written', left: [] });
    expect(byTheApp(swept.written)).toEqual([]);
    expect(swept.deletions).toBeGreaterThan(10);
  },
  120_000,
);
