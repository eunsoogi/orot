import '../../../test-support/mocks/conversationExecution';
import type { SqlDatabase } from '@orot/storage';
import { starts } from '../testSupport/freshStarts';
import {
  contents,
  deleteMemory,
  launch,
  markOnly,
  saveMemory,
  secret,
  tablesWithText,
} from '../testSupport/deletedMemoryText';
import {
  owner,
  rowsOf,
  saveWork,
  snapshots,
} from '../testSupport/recoveryOfMemory';

const save = (
  database: SqlDatabase,
  status: Parameters<typeof saveWork>[2],
  statements: readonly string[] = [],
) => saveWork(database, 'request', status, secret, statements);
const opened = async (database: SqlDatabase) => {
  await launch(database);
  await saveMemory(database, 'withdrawn');
};
const stop = (database: SqlDatabase, status: string) =>
  database.execute(
    "UPDATE conversation_requests SET status = ? WHERE id = 'request'",
    [status],
  );

/** No row below names the memory, so only the state of the request decides. */
const finished: Record<string, [Parameters<typeof saveWork>[2], string[]]> = {
  completed: ['completed', []],
  interrupted: ['interrupted', []],
  'continued once after its pause': [
    'interrupted',
    [...snapshots['a pause']('request').slice(1), owner('request', 1)],
  ],
  'interrupted before its pause named what it read': [
    'interrupted',
    [owner('request', 0, true, '{}')],
  ],
  'interrupted before its save was finished': [
    'interrupted',
    [
      owner('request', 1),
      ...snapshots['a finished save']('request')
        .slice(1)
        .map(sql => sql.replace("'committed', 'entry'", "'staged', NULL")),
    ],
  ],
  'interrupted during the call after its save': [
    'interrupted',
    [
      ...snapshots['a finished save']('request'),
      "conversation_operation_journal VALUES ('request', 'run-request', 'call-3', 'Other', '[]', 'pending', 1, 'claim', NULL, NULL)",
    ],
  ],
};

test.each(Object.keys(finished))(
  'deleting a memory empties a finished request without a source ID: %s',
  state =>
    starts(async database => {
      await opened(database);
      await save(database, ...finished[state]!);
      const before = await rowsOf(database, 'request');
      expect(await deleteMemory(database)).toBe(true);
      expect(await tablesWithText(database)).toEqual([]);
      const after = await rowsOf(database, 'request');
      expect(after.conversation_requests).toEqual(before.conversation_requests);
      expect(after.conversation_steering).toEqual(before.conversation_steering);
    }),
);

test.each(Object.keys(snapshots) as (keyof typeof snapshots)[])(
  'a request that can continue from %s without the memory stays',
  snapshot =>
    starts(
      async database => {
        await opened(database);
        await saveWork(
          database,
          'request',
          'interrupted',
          'Other',
          snapshots[snapshot]('request'),
        );
        const before = await rowsOf(database, 'request');
        expect(await deleteMemory(database)).toBe(true);
        expect(await rowsOf(database, 'request')).toEqual(before);
      },
      async database => {
        const before = await rowsOf(database, 'request');
        await launch(database);
        expect(await rowsOf(database, 'request')).toEqual(before);
      },
    ),
);

test.each(['completed', 'interrupted'])(
  'a running request without a source ID is emptied once %s',
  status =>
    starts(async database => {
      await opened(database);
      await save(database, 'active');
      const running = await rowsOf(database, 'request');
      expect(await deleteMemory(database)).toBe(true);
      expect(await rowsOf(database, 'request')).toEqual(running);
      await stop(database, status);
      expect(await tablesWithText(database)).toEqual([]);
    }),
);

test('a running request is emptied when the app ended during it', () =>
  starts(
    async database => {
      await opened(database);
      // The app can end between saving the boundary and the interruption.
      await save(database, 'active', [owner('request')]);
      expect(await deleteMemory(database)).toBe(true);
    },
    async database => {
      await launch(database);
      expect(await tablesWithText(database)).toEqual([]);
    },
  ));

test('a running request that can continue without the memory only stops at the next start', () =>
  starts(
    async database => {
      await opened(database);
      await saveWork(
        database,
        'request',
        'active',
        'Other',
        snapshots['a pause']('request'),
      );
      expect(await deleteMemory(database)).toBe(true);
    },
    async database => {
      const before = await rowsOf(database, 'request');
      delete before.conversation_requests;
      await launch(database);
      const after = await rowsOf(database, 'request');
      expect(after).toMatchObject(before);
      expect(after.conversation_requests).toMatchObject([
        { status: 'interrupted', interruption_reason: 'process-interrupted' },
      ]);
    },
  ));

test.each([
  ['a conversation', [owner('request')]],
  [
    'a daily report',
    ["daily_report_warm_checkpoints VALUES ('request', 'day', 'paused')"],
  ],
])('%s paused in the open app stays until the next start', (_name, rows) => {
  let stored: Awaited<ReturnType<typeof contents>>;
  return starts(
    async database => {
      await opened(database);
      await save(database, 'interrupted', rows);
      const paused = await rowsOf(database, 'request');
      expect(await deleteMemory(database)).toBe(true);
      expect(await rowsOf(database, 'request')).toEqual(paused);
    },
    async database => {
      await launch(database);
      expect(await tablesWithText(database)).toEqual([]);
      stored = await contents(database);
      expect(JSON.stringify(stored.typed_deletion_markers)).not.toContain(
        'request',
      );
    },
    async database => {
      const written = async () =>
        (
          await database.execute(
            'SELECT total_changes() AS written, schema_version FROM pragma_schema_version',
          )
        ).rows;
      const before = await written();
      await launch(database);
      expect(await written()).toEqual(before);
      expect(await contents(database)).toEqual(stored);
    },
  );
});

test.each([true, false])(
  'the first start empties finished work only when a memory was deleted: %s',
  deleted =>
    starts(
      async database => {
        await opened(database);
        if (deleted) await markOnly(database);
        await save(database, 'interrupted', [owner('request')]);
      },
      async database => {
        const before = await rowsOf(database, 'request');
        await launch(database);
        if (deleted) expect(await tablesWithText(database)).toEqual([]);
        else expect(await rowsOf(database, 'request')).toEqual(before);
      },
    ),
);
