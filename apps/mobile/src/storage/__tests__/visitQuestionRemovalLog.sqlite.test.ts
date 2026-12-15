import { visitHealthFixture } from '../../agent/visitQuestions/testSupport/healthContextFixture';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { notifyLocalSourceDeleted } from '../localDataClearEvents';
import {
  subscribeVisitQuestionRemovals,
  trackVisitQuestionRemovals,
  visitQuestionRemovalsSettled,
} from '../visitQuestionRemovalLog';

/** A commit publishes the IDs of the saved questions it removed, whatever
 * storage rule removed them, and nothing when it removed none. */
test('a committed removal publishes exactly the saved question rows it took', async () => {
  const f = await visitHealthFixture();
  const published: string[][] = [];
  const stop = subscribeVisitQuestionRemovals(ids =>
    published.push([...(ids ?? ['(lost)'])]),
  );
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
    // #3142: a row that only falls inside the saved period is not a direct
    // source; deleting it keeps the question and publishes nothing.
    await remove(f.observation.id);
    expect(published).toEqual([]);
    expect(
      (
        await f.database.execute(
          'SELECT id FROM visit_questions WHERE id = ?',
          [question!.id],
        )
      ).rows,
    ).toEqual([{ id: question!.id }]);
    await f.database.execute('DELETE FROM visit_questions WHERE id = ?', [
      question!.id,
    ]);
    notifyLocalSourceDeleted('healthkit', new Set(['synthetic-unrelated']));
    await visitQuestionRemovalsSettled();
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

async function bareLog(current?: () => boolean) {
  const f = openSqliteTestDatabase(':memory:');
  await f.database.execute(
    'CREATE TABLE visit_questions (id TEXT PRIMARY KEY)',
  );
  const untrack = await trackVisitQuestionRemovals(f.database, current);
  const published: (string[] | undefined)[] = [];
  const stop = subscribeVisitQuestionRemovals(ids =>
    published.push(ids && [...ids]),
  );
  // Any announced commit reads the log; this one names an unrelated row.
  const announce = async () => {
    notifyLocalSourceDeleted('healthkit', new Set(['synthetic-unrelated']));
    await visitQuestionRemovalsSettled();
  };
  const close = () => {
    stop();
    untrack();
    f.close();
  };
  return { ...f, published, announce, close };
}

test('one commit removing more rows than any page publishes every ID', async () => {
  const f = await bareLog();
  try {
    await f.database.transaction(async tx => {
      for (let i = 0; i < 600; i++)
        await tx.execute('INSERT INTO visit_questions VALUES (?)', [`q${i}`]);
      await tx.execute('DELETE FROM visit_questions');
    });
    await f.announce();
    expect(f.published).toHaveLength(1);
    expect(new Set(f.published[0])).toEqual(
      new Set(Array.from({ length: 600 }, (_, i) => `q${i}`)),
    );
  } finally {
    f.close();
  }
});

/** Fail the next `count` statements that match `pattern`. */
function failing(f: Awaited<ReturnType<typeof bareLog>>, pattern: RegExp) {
  const execute = f.database.execute.bind(f.database);
  let failures = 0;
  f.database.execute = (query, parameters) =>
    pattern.test(query) && failures-- > 0
      ? Promise.reject(new Error('Synthetic busy database.'))
      : execute(query, parameters);
  return {
    execute,
    fail: (count: number) => {
      failures = count;
    },
  };
}

test.each([
  ['the log read fails twice', /^SELECT seq, id/],
  ['the log read and its recovery fail', /^SELECT seq, id|^PRAGMA temp_store/],
])(
  'when %s, the commit reports lost at once and the next one delivers',
  async (_, pattern) => {
    const f = await bareLog();
    const db = failing(f, pattern);
    try {
      await db.execute("INSERT INTO visit_questions VALUES ('selected')");
      await db.execute('DELETE FROM visit_questions');
      db.fail(2);
      await f.announce();
      expect(f.published).toEqual([undefined]);
      // The live connection is still tracked and its entries were kept.
      await f.announce();
      expect(f.published).toEqual([undefined, ['selected']]);
    } finally {
      f.close();
    }
  },
);

test('a retired owner stops tracking without reporting loss', async () => {
  let live = true;
  const f = await bareLog(() => live);
  const db = failing(f, /visit_question_removals|temp_store/);
  try {
    await db.execute("INSERT INTO visit_questions VALUES ('selected')");
    await db.execute('DELETE FROM visit_questions');
    live = false;
    db.fail(Infinity);
    await f.announce();
    await f.announce();
    expect(f.published).toEqual([]);
  } finally {
    f.close();
  }
});

test('a dropped log reports that removals may have been lost', async () => {
  const f = await bareLog();
  try {
    await f.database.execute("INSERT INTO visit_questions VALUES ('selected')");
    await f.database.execute('DELETE FROM visit_questions');
    // Changing the TEMP storage drops every TEMP object of the connection.
    await f.database.execute('PRAGMA temp_store = FILE');
    await f.announce();
    expect(f.published).toEqual([undefined]);
    // The log was installed again and records later removals.
    await f.database.execute("INSERT INTO visit_questions VALUES ('later')");
    await f.database.execute('DELETE FROM visit_questions');
    await f.announce();
    expect(f.published).toEqual([undefined, ['later']]);
  } finally {
    f.close();
  }
});
