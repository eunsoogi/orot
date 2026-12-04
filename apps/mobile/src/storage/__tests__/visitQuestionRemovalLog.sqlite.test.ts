import { visitHealthFixture } from '../../agent/visitQuestions/testing/healthContextFixture';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import {
  subscribeVisitQuestionRemovals,
  visitQuestionRemovalsSettled,
} from '../visitQuestionRemovalLog';

/** A commit publishes the IDs of the saved questions it removed, whatever
 * storage rule removed them, and nothing when it removed none. */
test('a committed removal publishes exactly the saved question rows it took', async () => {
  const f = await visitHealthFixture();
  const published: string[][] = [];
  const stop = subscribeVisitQuestionRemovals(ids => published.push([...ids]));
  try {
    await f.save();
    const [question] = await f.records.list('visit_question');
    const remove = async (id: string) => {
      await commitHealthKitChanges(f.records, async writer =>
        Number(await writer.delete('health_observation', id)),
      );
      await visitQuestionRemovalsSettled();
    };
    await f.records.put('health_observation', {
      ...f.observation,
      id: 'synthetic-outside',
      effectiveAt: '2012-01-01T00:00:00Z',
    });
    await remove('synthetic-outside');
    expect(published).toEqual([]);
    // The health context reader sets the same TEMP storage; the log stays.
    await f.database.execute('PRAGMA temp_store = MEMORY');
    await remove(f.observation.id);
    expect(published).toEqual([[question!.id]]);
  } finally {
    stop();
    f.close();
  }
});

test('the log reads nothing until a commit announces itself, then once', async () => {
  const f = await visitHealthFixture();
  let reads = 0;
  const execute = f.database.execute.bind(f.database);
  f.database.execute = (query, parameters) => {
    if (/visit_question_removals/.test(query)) reads++;
    return execute(query, parameters);
  };
  try {
    await f.save();
    await f.records.put('health_observation', {
      ...f.observation,
      id: 'synthetic-insert',
    });
    await visitQuestionRemovalsSettled();
    expect(reads).toBe(0);
    await commitHealthKitChanges(f.records, async writer =>
      Number(await writer.delete('health_observation', 'synthetic-insert')),
    );
    await visitQuestionRemovalsSettled();
    expect(reads).toBe(1);
  } finally {
    f.close();
  }
});
