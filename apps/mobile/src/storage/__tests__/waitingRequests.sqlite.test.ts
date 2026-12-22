import '../../../test-support/mocks/conversationExecution';
import type { SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import {
  deleteMemory,
  launch,
  markOnly,
  saveMemory,
  secret,
  states,
  tablesWithText,
  type State,
} from '../testSupport/deletedMemoryText';
import { startRequest } from '../testSupport/answerFromMemory';
import { starts } from '../testSupport/freshStarts';
import {
  owner,
  rowsOf,
  saveWork,
  snapshots,
} from '../testSupport/recoveryOfMemory';

const every = Object.keys(states) as State[];
const waiting = async (database: SqlDatabase) =>
  (
    await database.execute(
      "SELECT source_id FROM typed_deletion_markers WHERE marker_table = 'recovery_of_deleted_memory'",
    )
  ).rows.map(row => row.source_id);
const setStatus = (database: SqlDatabase, status: string) =>
  database.execute(
    "UPDATE conversation_requests SET status = ? WHERE id = 'request'",
    [status],
  );
const changes = async (database: SqlDatabase) =>
  (
    await database.execute(
      'SELECT total_changes() AS written, schema_version FROM pragma_schema_version',
    )
  ).rows;

test.each(every)(
  'a running request that saved nothing yet waits, answers and is released: %s',
  state =>
    starts(async database => {
      await launch(database);
      await saveMemory(database, state);
      const storage = await startRequest(database, 'Synthetic question');
      const running = await rowsOf(database, 'request');
      expect(await deleteMemory(database)).toBe(true);
      expect(await waiting(database)).toEqual(['request']);
      expect(await rowsOf(database, 'request')).toEqual(running);
      await storage.append({
        id: 'request',
        sessionId: 'session',
        createdAt: '2026-11-14T00:00:00.000Z',
        providerId: 'provider',
        modelId: 'model',
        status: 'complete',
        question: 'Synthetic question',
        answer: 'Synthetic answer',
        sources: [],
        citations: [],
      });
      const after = await rowsOf(database, 'request');
      expect(after.conversation_requests).toMatchObject([
        { status: 'completed' },
      ]);
      expect(JSON.stringify(after)).toContain('Synthetic answer');
      expect(await waiting(database)).toEqual([]);
    }),
);

test.each(Object.keys(snapshots) as (keyof typeof snapshots)[])(
  'a request that this process can still run waits beside %s',
  snapshot =>
    starts(
      async database => {
        await launch(database);
        await saveMemory(database, 'withdrawn');
        await saveWork(database, 'request', 'interrupted', 'Other', [
          ...snapshots[snapshot]('request'),
        ]);
        const paused = await rowsOf(database, 'request');
        expect(await deleteMemory(database)).toBe(true);
        // Nothing of the request changes, and it can become active again.
        expect(await rowsOf(database, 'request')).toEqual(paused);
      },
      async database => {
        await launch(database);
        await setStatus(database, 'active');
        await database.execute(
          "UPDATE conversation_operation_journal SET result = 'Later' WHERE request_id = 'request'",
        );
        await setStatus(database, 'completed');
        expect(await waiting(database)).toEqual([]);
      },
    ),
);

test('a request deleted while it waits leaves no marker after the next start', () =>
  starts(
    async database => {
      await launch(database);
      await saveMemory(database, 'withdrawn');
      await saveWork(database, 'request', 'active', 'Other');
      expect(await deleteMemory(database)).toBe(true);
      await database.execute(
        "DELETE FROM conversation_requests WHERE id = 'request'",
      );
    },
    async database => {
      await launch(database);
      expect(await waiting(database)).toEqual([]);
    },
  ));

describe('text that an earlier build saved after the deletion', () => {
  // The row of a memory with an existing record is gone, so only its marker
  // says that there was one.
  const leaked =
    (status: 'active' | 'interrupted', deleted: boolean) =>
    async (database: SqlDatabase) => {
      await launch(database);
      await database.execute(
        'DROP TRIGGER conversation_deleted_memory_recovery',
      );
      if (deleted) await markOnly(database);
      await saveWork(database, 'request', status, secret, [
        owner('request', 1),
      ]);
      await saveWork(
        database,
        'paused',
        'interrupted',
        'Other',
        snapshots['a pause']('paused'),
      );
    };

  test.each(['active', 'interrupted'] as const)(
    'is gone once the app started, and later starts write nothing: %s',
    status =>
      starts(
        leaked(status, true),
        async database => {
          const paused = await rowsOf(database, 'paused');
          await launch(database);
          await createConversationArtifactStorage(
            database,
          ).interruptRecoveredRequests();
          expect(await tablesWithText(database)).toEqual([]);
          expect(await rowsOf(database, 'paused')).toEqual(paused);
          expect(await waiting(database)).toEqual(['paused']);
        },
        async database => {
          const before = await changes(database);
          await launch(database);
          expect(await changes(database)).toEqual(before);
        },
      ),
  );

  test('stays when no memory was deleted', () =>
    starts(leaked('interrupted', false), async database => {
      const before = await rowsOf(database, 'request');
      await launch(database);
      expect(await rowsOf(database, 'request')).toEqual(before);
      expect(await waiting(database)).toEqual([]);
    }));
});
