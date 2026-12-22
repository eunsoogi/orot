import '../../../test-support/mocks/conversationExecution';
import { captureColdRagConversationState } from '../../aiFeatures/integration/coldRagConversationState';
import { coldRagFactoryFixture } from '../../aiFeatures/integration/testSupport/coldRagFactoryFixture';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { starts } from '../testSupport/freshStarts';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';
import {
  citeMemory,
  contents,
  deleteMemory,
  launch,
  markOnly,
  saveMemory,
  secret,
  tablesWithText,
} from '../testSupport/deletedMemoryText';
import {
  addEvidence,
  readings,
  rowsOf,
  saveOtherWork,
  saveWork,
  type Reading,
} from '../testSupport/recoveryOfMemory';

const every = Object.keys(readings) as Reading[];
const epoch = 'SELECT value FROM conversation_journal_epoch';

test.each(
  every.flatMap(reading =>
    (['interrupted', 'completed'] as const).map(
      status => [reading, status] as const,
    ),
  ),
)(
  'deleting a memory erases the recovery data of what read it: %s, %s',
  (reading, status) =>
    starts(async database => {
      await launch(database);
      await saveMemory(database, 'withdrawn');
      await saveOtherWork(database);
      await saveWork(
        database,
        'request',
        status,
        secret,
        readings[reading]('request', 'memory'),
      );
      const other = await rowsOf(database, 'other');
      const { conversation_request_previews: preview } = await rowsOf(
        database,
        'request',
      );
      const before = (await database.execute(epoch)).rows;
      expect(await deleteMemory(database)).toBe(true);
      expect(await tablesWithText(database)).toEqual([]);
      const after = await rowsOf(database, 'request');
      // The answer on screen, the question and what the person typed stay.
      expect(after.conversation_request_previews).toEqual(preview);
      expect(after.conversation_requests).toHaveLength(1);
      expect(after.conversation_steering).toHaveLength(1);
      expect(after.conversation_operation_journal).toEqual(
        ['call-1', 'call-2'].map(id =>
          expect.objectContaining({ operation_id: id, status: 'invalidated' }),
        ),
      );
      expect(await rowsOf(database, 'other')).toEqual(other);
      expect((await database.execute(epoch)).rows).toEqual(before);
    }),
);

test.each(['completed', 'interrupted'] as const)(
  'a running answer keeps its recovery data until it is %s',
  status =>
    starts(async database => {
      await launch(database);
      await saveMemory(database, 'withdrawn');
      await saveOtherWork(database);
      await saveWork(
        database,
        'request',
        'active',
        secret,
        readings['a tool step']('request', 'memory'),
      );
      const running = await rowsOf(database, 'request');
      const other = await rowsOf(database, 'other');
      expect(await deleteMemory(database)).toBe(true);
      expect(await rowsOf(database, 'request')).toEqual(running);
      // The step may be discarded once its source is gone.
      await database.execute('DELETE FROM conversation_tool_events');
      await database.execute(
        "UPDATE conversation_requests SET status = ? WHERE id = 'request'",
        [status],
      );
      expect(await tablesWithText(database)).toEqual([]);
      expect(await rowsOf(database, 'other')).toEqual(other);
      const { rows } = await database.execute(
        "SELECT 1 FROM typed_deletion_markers WHERE source_id = 'request'",
      );
      expect(rows).toEqual([]);
    }),
);

test('an answer that ran when the app ended is not continued with a deleted memory', () =>
  starts(
    async database => {
      await launch(database);
      await saveMemory(database, 'withdrawn');
      await saveWork(
        database,
        'request',
        'active',
        secret,
        readings['a tool step']('request', 'memory'),
      );
      expect(await deleteMemory(database)).toBe(true);
    },
    async database => {
      await launch(database);
      await createConversationArtifactStorage(
        database,
      ).interruptRecoveredRequests();
      expect(await tablesWithText(database)).toEqual([]);
      const { rows } = await database.execute(
        'SELECT status, interruption_reason FROM conversation_requests',
      );
      expect(rows).toEqual([
        { status: 'interrupted', interruption_reason: 'process-interrupted' },
      ]);
    },
  ));

test.each(['initial', 'later'] as const)(
  'the continuation data that a turn really captures names its %s evidence',
  async kind => {
    const f = await coldRagFactoryFixture();
    const item = addEvidence(f.registry, 'reviewed_memory', 'memory', secret);
    const batch = { items: [item], coverage: [], conflicts: [] };
    const reconstruction = await captureColdRagConversationState({
      ...f,
      sessionId: 'session',
      operationRunId: 'run',
      knownCallIds: [],
      batches: kind === 'later' ? [batch] : [],
      options:
        kind === 'initial'
          ? { ...f.options, initialEvidence: batch }
          : f.options,
      signal: f.controller.signal,
    });
    await starts(async database => {
      await launch(database);
      await saveMemory(database, 'withdrawn');
      await saveWork(database, 'request', 'interrupted', secret);
      await database.execute(
        "INSERT INTO conversation_cold_resumes VALUES ('request', ?, '{}', 0)",
        [JSON.stringify({ ...f.descriptor, reconstruction })],
      );
      expect(await deleteMemory(database)).toBe(true);
      expect(await tablesWithText(database)).toEqual([]);
    });
  },
);

test('closing the results that cite a memory leaves other work', () =>
  withSavedReports(
    async f => {
      await citeMemory(f, await saveMemory(f.db, 'withdrawn'));
    },
    async ({ database }) => {
      await launch(database);
      await saveOtherWork(database);
      const other = await rowsOf(database, 'other');
      const before = (await database.execute(epoch)).rows;
      expect(await deleteMemory(database)).toBe(true);
      const { rows } = await database.execute(
        'SELECT 1 FROM conversation_invalid_summaries',
      );
      expect(rows).not.toEqual([]);
      expect(await rowsOf(database, 'other')).toEqual(other);
      expect((await database.execute(epoch)).rows).toEqual(before);
    },
  ));

test('work without a stored source ID is left as it is', () =>
  starts(async database => {
    await launch(database);
    await saveMemory(database, 'withdrawn');
    await saveWork(database, 'request', 'interrupted', 'Unknown');
    const before = await rowsOf(database, 'request');
    expect(await deleteMemory(database)).toBe(true);
    expect(await rowsOf(database, 'request')).toEqual(before);
  }));

test('the first start erases the recovery data of a memory deleted earlier, the next writes nothing', async () => {
  let other: Awaited<ReturnType<typeof rowsOf>>;
  let stored: Awaited<ReturnType<typeof contents>>;
  await starts(
    async database => {
      await launch(database);
      await saveMemory(database, 'withdrawn');
      await markOnly(database);
      await saveOtherWork(database);
      for (const reading of every)
        await saveWork(
          database,
          reading,
          'interrupted',
          secret,
          readings[reading](reading, 'memory'),
        );
      // An earlier build has no trigger for an answer that is still running.
      await database.execute(
        'DROP TRIGGER IF EXISTS conversation_deleted_memory_recovery',
      );
      other = await rowsOf(database, 'other');
      expect(await tablesWithText(database)).toContain(
        'conversation_operation_journal',
      );
    },
    async database => {
      await launch(database);
      expect(await tablesWithText(database)).toEqual([]);
      expect(await rowsOf(database, 'other')).toEqual(other);
      stored = await contents(database);
    },
    async database => {
      const state = async () =>
        (
          await database.execute(
            'SELECT total_changes() AS written, schema_version FROM pragma_schema_version',
          )
        ).rows;
      const before = await state();
      await launch(database);
      expect(await state()).toEqual(before);
      expect(await contents(database)).toEqual(stored);
    },
  );
});
