import '../../../test-support/mocks/conversationExecution';
import { enqueueExistingHistoryMemories } from '../../memory/userStatementMemoryProcessing';
import { eraseEarlierRetiredAgentMemories } from '../agentMemoryTextErasure';
import { reviewedMemoryChunkId } from '../reviewedMemoryIdentity';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';
import {
  citeMemory,
  contents,
  deleteMemory,
  erasedInPlace,
  launch,
  listed,
  markOnly,
  memoryRecord,
  saveMemory,
  states,
  tablesWithText,
  withdraw,
  type Opened,
  type State,
} from '../testSupport/deletedMemoryText';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';

const everyState = Object.keys(states) as State[];

/** What each screen shows of every saved result. */
async function shown(opened: Opened) {
  const ids = ['typed', 'legacy', 'visit', 'report', 'chat', 'memory-chat'];
  const summaries = [
    'health-summary',
    'standalone-possibility',
    'built-summary',
  ];
  const result: Record<string, unknown> = {
    research: await opened.research.readSaved(1),
  };
  for (const id of ids)
    result[`conversation ${id}`] = await opened.conversation(id);
  for (const id of [...ids, ...summaries])
    result[`records ${id}`] = await opened.records(id);
  return result;
}

/** Everything but the memory itself, its marker and the list counters. */
async function otherContents(opened: Opened) {
  const all = await contents(opened.database);
  for (const name of Object.keys(all))
    if (
      /^(agent_memory_rec|recent_catalog_revision|typed_deletion)/u.test(name)
    )
      delete all[name];
  return all;
}

/** Rows that close a citing result when its memory goes (#4382). */
const closing = [
  'conversation_artifact_withdrawn_sources',
  'conversation_invalid_summaries',
  'saved_report_source_edits',
];

const changes = async ({ database }: Opened) =>
  (await database.execute('SELECT total_changes() AS n')).rows[0]?.n;

test.each(everyState)(
  'deleting a memory removes its text everywhere: %s',
  state =>
    withSavedReports(
      async f => {
        await launch(f.db);
        await saveMemory(f.db, state);
        await withdraw(f.db, state);
        expect(await tablesWithText(f.db)).toEqual(['agent_memory_records']);
        expect(await listed(f.db)).toEqual(['memory']);
        expect(await deleteMemory(f.db)).toBe(true);
        expect(await tablesWithText(f.db)).toEqual([]);
        expect(await listed(f.db)).toEqual([]);
      },
      async opened => {
        const { database } = opened;
        expect(await tablesWithText(database)).toEqual([]);
        await launch(database);
        expect(await listed(database)).toEqual([]);
        expect(await tablesWithText(database)).toEqual([]);
        // The original of a typed note must not be projected a second time.
        await enqueueExistingHistoryMemories(database);
        if (state === 'copied from a typed note') {
          const { rows } = await database.execute(
            'SELECT * FROM user_statement_memory_jobs',
          );
          expect(rows).toEqual([]);
          const notes = await database.execute(
            "SELECT 1 FROM manual_history_entries WHERE id = 'typed-note'",
          );
          expect(notes.rows).toHaveLength(1);
        }
      },
    ),
);

test.each(erasedInPlace)(
  'erasing a memory closes the results that cite it and changes nothing else: %s',
  state =>
    withSavedReports(
      async f => {
        await citeMemory(f, await saveMemory(f.db, state));
        await withdraw(f.db, state);
      },
      async opened => {
        await launch(opened.database);
        const before = await shown(opened);
        expect(Object.values(before)).not.toContain(null);
        const others = await otherContents(opened);
        expect(await deleteMemory(opened.database)).toBe(true);
        const after = await otherContents(opened);
        for (const name of closing) {
          expect([name, others[name]]).toEqual([name, []]);
          expect(after[name]).not.toEqual([]);
          delete after[name];
          delete others[name];
        }
        // The exact reviewed-memory index fence is the only additional
        // intentional side effect; no raw-source fence or peer row changes.
        expect(after).toEqual({
          ...others,
          rag_embedding_removed_chunks: [
            ...(others.rag_embedding_removed_chunks ?? []),
            { chunk_id: reviewedMemoryChunkId('memory') },
          ],
        });
        // The closed answer stays, without a link to the deleted memory.
        const closed = 'conversation memory-chat';
        expect(await shown(opened)).toEqual({
          ...before,
          [closed]: {
            ...(before[closed] as object),
            savedCitations: undefined,
            savedCitationSourceCount: 0,
          },
        });
        // The answer no longer proves its source, so it is not new evidence.
        expect(
          await opened.storage.read('memory-chat').catch(() => null),
        ).toBeNull();
      },
    ),
);

test.each(erasedInPlace)(
  'opening an earlier database erases only memories that the person deleted: %s',
  state =>
    withSavedReports(
      async f => {
        await citeMemory(f, await saveMemory(f.db, state));
        await withdraw(f.db, state);
        await markOnly(f.db);
        await f.db.execute(
          'INSERT INTO agent_memory_records(id, record_json) VALUES (?, ?)',
          [
            'kept',
            JSON.stringify(memoryRecord('kept', 'withdrawn', 'Kept memory')),
          ],
        );
        // Neither another kind nor another table's marker is the person's.
        await f.db.execute(
          "INSERT INTO typed_deletion_markers VALUES ('saved_agent_memory', 'kept', 'other'), ('memory_removed_with_source', 'kept', 'reviewed_memory')",
        );
      },
      async opened => {
        const { database } = opened;
        const kept = async () =>
          (
            await database.execute(
              "SELECT record_json FROM agent_memory_records WHERE id = 'kept'",
            )
          ).rows;
        const before = await kept();
        const text = await tablesWithText(database);
        expect(text).toEqual(['agent_memory_records']);
        // Install the guards alone first, to compare only the cleanup.
        await createSymptomSummaryStorage(database).prepareRetentionGuards();
        const others = await otherContents(opened);
        const display = await shown(opened);
        await launch(database);
        expect(await tablesWithText(database)).toEqual([]);
        expect(await kept()).toEqual(before);
        expect(await shown(opened)).toEqual(display);
        const after = await otherContents(opened);
        for (const [name, rows] of Object.entries(others))
          if (rows.length) expect([name, after[name]]).toEqual([name, rows]);
        expect(await listed(database)).toEqual(['kept']);
      },
    ),
);

test('results outlive the cleanup when an earlier build left its own guards', () =>
  withSavedReports(
    async f => {
      await citeMemory(f, await saveMemory(f.db, 'built on a deleted record'));
      await markOnly(f.db);
    },
    async opened => {
      const { database } = opened;
      const display = await shown(opened);
      // These definitions removed what cites a memory on any change of its row.
      for (const [name, cited] of [
        ['conversation_memory_changed', 'conversation_artifacts WHERE id'],
        ['tool_memory_changed', 'conversation_tool_events WHERE message_id'],
      ]) {
        await database.execute(`DROP TRIGGER ${name}`);
        await database.execute(
          `CREATE TRIGGER ${name} AFTER UPDATE ON agent_memory_records BEGIN DELETE FROM ${cited} IN (SELECT artifact_id FROM conversation_artifact_sources WHERE record_kind = 'reviewed_memory' AND record_id = OLD.id); END`,
        );
      }
      const count = async () =>
        (
          await database.execute(
            'SELECT (SELECT count(*) FROM conversation_artifacts) AS answers, (SELECT count(*) FROM conversation_tool_events) AS steps',
          )
        ).rows;
      const before = await count();
      await launch(database);
      expect(await tablesWithText(database)).toEqual([]);
      expect(await count()).toEqual(before);
      expect(await shown(opened)).toEqual(display);
    },
  ));

test('the next opening has nothing left to write', async () => {
  await withSavedReports(
    async f => {
      await launch(f.db);
      await saveMemory(f.db, 'withdrawn');
      await markOnly(f.db);
    },
    async opened => {
      const { database } = opened;
      await launch(database);
      expect(await tablesWithText(database)).toEqual([]);
      const before = await changes(opened);
      const transaction = jest.fn();
      await eraseEarlierRetiredAgentMemories({
        execute: database.execute,
        transaction,
      });
      expect(transaction).not.toHaveBeenCalled();
      expect(await changes(opened)).toBe(before);
    },
  );
});
