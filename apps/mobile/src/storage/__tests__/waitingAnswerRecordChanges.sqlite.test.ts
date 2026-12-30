import '../../../test-support/mocks/conversationExecution';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import type { AnswerReads } from '../../aiFeatures/integration/answerReads';
import { saveWaitingReads } from '../conversationWaitingReads';
import { launch } from '../testSupport/deletedMemoryText';
import { starts } from '../testSupport/freshStarts';
import {
  owner,
  rowsOf,
  saveWork,
  snapshots,
} from '../testSupport/recoveryOfMemory';

const discarded = `UPDATE conversation_journal_epoch SET value = value + 1 WHERE id = 1;
        UPDATE conversation_operation_journal
        SET status = 'invalidated', input = NULL, refs = NULL, result = NULL, claim = NULL;`;
/** What an earlier build installed: any changed or deleted record discarded the
 * stored work of every waiting answer. */
const earlierBuild = [
  'CREATE TABLE conversation_journal_epoch (id INTEGER PRIMARY KEY, value INTEGER NOT NULL)',
  'INSERT INTO conversation_journal_epoch VALUES (1, 7)',
  'ALTER TABLE conversation_cold_resumes ADD COLUMN epoch INTEGER NOT NULL DEFAULT 7',
  'ALTER TABLE conversation_action_recovery ADD COLUMN epoch INTEGER NOT NULL DEFAULT 7',
  ...['UPDATE', 'DELETE'].map(
    event => `CREATE TRIGGER journal_source_health_observations_${event}
        AFTER ${event} ON health_observations BEGIN ${discarded} END`,
  ),
  `CREATE TRIGGER steering_epoch_changed AFTER UPDATE ON conversation_journal_epoch BEGIN
      DELETE FROM conversation_steering; DELETE FROM conversation_steering_bindings; END`,
  ...['cold_resume', 'action_recovery'].map(
    name => `CREATE TRIGGER ${name}_epoch_changed AFTER UPDATE OF value ON conversation_journal_epoch BEGIN
      DELETE FROM conversation_${name === 'cold_resume' ? 'cold_resumes' : name}; END`,
  ),
];

const day = (id: string, date = '2026-10-02') => {
  const at = `${date}T01:00:00Z`;
  return {
    ...healthObservation(id, 'heart_rate', at),
    recordedAt: at,
    ingestedAt: at,
  };
};
const records = (database: SqlDatabase) => createRecordRepository(database);
const put = (database: SqlDatabase, record: ReturnType<typeof day>) =>
  records(database).put('health_observation', record);
const remove = (database: SqlDatabase, id: string) =>
  records(database).delete('health_observation', id);

async function addAndEdit(database: SqlDatabase) {
  await put(database, day('added'));
  await put(database, { ...day('read'), ingestedAt: '2026-10-06T00:00:00Z' });
}

const waiting = (
  database: SqlDatabase,
  id: string,
  continues: keyof typeof snapshots = 'a pause',
) => saveWork(database, id, 'interrupted', 'Other', snapshots[continues](id));

/** Nothing is left that would continue the answer. The question stays. */
async function expectEnded(database: SqlDatabase, id: string) {
  const rows = await rowsOf(database, id);
  expect(rows).toMatchObject({
    conversation_requests: [{ question: 'Synthetic question' }],
  });
  for (const row of rows.conversation_operation_journal ?? [])
    expect(row).toMatchObject({ input: null, result: null });
  expect(rows).not.toHaveProperty('conversation_cold_resumes');
  expect(rows).not.toHaveProperty('conversation_action_recovery');
  expect(rows).not.toHaveProperty('conversation_steering_bindings');
}

test.each(['a pause', 'a finished save'] as const)(
  'an update of the app keeps an answer that waits after %s through record changes',
  async continues => {
    let before: Awaited<ReturnType<typeof rowsOf>>;
    await starts(
      async database => {
        await launch(database);
        await put(database, day('read'));
        await waiting(database, 'waiting', continues);
        before = await rowsOf(database, 'waiting');
        for (const sql of earlierBuild) await database.execute(sql);
      },
      async database => {
        await launch(database);
        expect(await rowsOf(database, 'waiting')).toEqual(before);
        await addAndEdit(database);
        expect(await rowsOf(database, 'waiting')).toEqual(before);
      },
      async database => {
        await launch(database);
        expect(await rowsOf(database, 'waiting')).toEqual(before);
        // The earlier build did not store which records the answer had read.
        await remove(database, 'added');
        await expectEnded(database, 'waiting');
      },
    );
  },
);

const named: AnswerReads = {
  records: [['health_observation', 'read']],
  periods: [],
};
const period: AnswerReads = {
  records: [],
  periods: [
    {
      scope: {
        kind: 'health_context_period',
        version: 1,
        topic: 'measurements',
        window: {
          fromInclusive: '2026-10-01T00:00:00Z',
          toExclusive: '2026-10-05T00:00:00Z',
          timeZone: 'UTC',
        },
      },
      deletionGeneration: 0,
    },
  ],
};

test.each([
  ['the record itself', named],
  ['the period of the record', period],
])('only the answers that read %s end when it is deleted', (_name, reads) =>
  starts(async database => {
    await launch(database);
    await put(database, day('read'));
    await put(database, day('unread', '2026-09-01'));
    for (const [id, read] of [
      ['reader', reads],
      ['other', { records: [['health_observation', 'kept']], periods: [] }],
    ] as const) {
      await waiting(database, id);
      await database.transaction(tx => saveWaitingReads(tx, id, read));
    }
    const reader = await rowsOf(database, 'reader');
    const other = await rowsOf(database, 'other');
    await addAndEdit(database);
    await remove(database, 'unread');
    expect(await rowsOf(database, 'reader')).toEqual(reader);
    await remove(database, 'read');
    await expectEnded(database, 'reader');
    expect(await rowsOf(database, 'other')).toEqual(other);
  }),
);

test('a running answer keeps its work until the app starts again', () =>
  starts(
    async database => {
      await launch(database);
      await put(database, day('read'));
      await saveWork(database, 'running', 'active', 'Other', [
        owner('running', 1, false),
      ]);
      const before = await rowsOf(database, 'running');
      await remove(database, 'read');
      expect(await rowsOf(database, 'running')).toEqual(before);
    },
    async database => {
      await launch(database);
      await expectEnded(database, 'running');
    },
  ));
