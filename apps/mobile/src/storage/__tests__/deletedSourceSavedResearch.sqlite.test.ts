import '../../../test-support/mocks/conversationExecution';
import {
  deletionMarkTables,
  markDeleted,
} from '../../aiFeatures/integration/testSupport/deletionMarks';
import {
  deleteInApp,
  deleteRecordOfKind,
  otherRecordKinds,
  putRecordOfKind,
  recordDeletions,
} from '../testSupport/recordDeletions';
import {
  otherRecord,
  saveOtherRecord,
} from '../testSupport/savedReportOverTwoRecords';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';
import {
  expectClosed,
  expectRemoved,
  expectShown,
  generated,
  openRecordLink,
  result,
  saveResearch,
  session,
  type Fixture,
} from '../testSupport/savedResearchOverOneRecord';

test.each(recordDeletions)(
  'research and what was built on it stay for display only after its record is deleted by %s',
  (_way, remove, recordId) =>
    withSavedReports(
      async f => {
        await saveResearch(f, f.personal, await saveOtherRecord(f));
        await remove(f);
      },
      async opened => {
        await expectShown(opened);
        // Only the deleted record's own link says that it is gone.
        expect((await openRecordLink(opened)).source).toEqual({
          status: 'missing',
        });
        expect(
          (await openRecordLink(opened, undefined, 'report', 1)).source,
        ).toMatchObject({
          status: 'available',
          document: { records: [{ record: { id: otherRecord.id } }] },
        });
        await expectClosed(opened);
      },
      recordId,
    ),
);

test.each(deletionMarkTables)(
  'the link inside research to a record marked in %s, whose row is still there, says that it is gone',
  table =>
    withSavedReports(
      async f => {
        await saveResearch(f, f.personal, await saveOtherRecord(f));
        await markDeleted(f.db, table, 'inside', 'health_observation');
        // A mark for another kind says nothing about this record.
        await markDeleted(f.db, table, otherRecord.id, 'dose_event');
      },
      async opened => {
        expect((await openRecordLink(opened)).source).toEqual({
          status: 'missing',
        });
        expect(
          (await openRecordLink(opened, undefined, 'report', 1)).source,
        ).toMatchObject({
          status: 'available',
          document: { records: [{ record: { id: otherRecord.id } }] },
        });
      },
    ),
);

test.each(otherRecordKinds)('research outlives a deleted %s', kind =>
  withSavedReports(
    async f => {
      const id = await putRecordOfKind(f, kind);
      await saveResearch(f);
      await f.db.execute(
        'INSERT INTO research_artifact_sources VALUES (1, ?, ?)',
        [kind, id],
      );
      await deleteRecordOfKind(f, kind, id);
    },
    async opened => {
      await expectShown(opened);
      await expectClosed(opened);
    },
  ),
);

test('research built on research, and on a kept summary, stays as well', () =>
  withSavedReports(
    async f => {
      const { research, source } = await saveResearch(f);
      const summary = generated(
        'generated_summary',
        'health-summary',
        'symptom_summary',
        await f.summaryStorage.read('health-summary'),
      );
      await research.append(
        [{ ...result([source, summary]), requestKey: 'outer' }],
        await research.currentGeneration(),
        undefined,
        session,
      );
      await deleteInApp(f);
      await research.rebuildSearchIndex();
      await expect(
        f.save('later', { sources: [source], citations: [source.reference] }),
      ).rejects.toThrow();
    },
    async opened => {
      await expectShown(opened);
      await expectClosed(opened);
      expect(await opened.research.readSaved(2)).not.toBeNull();
      expect(await opened.research.read(2)).toBeNull();
    },
  ));

test.each([
  [
    'the result',
    'DELETE FROM research_artifacts WHERE id = 1',
    ['report', 'chat', 'built-summary'] as const,
  ],
  [
    'its conversation',
    "DELETE FROM conversation_artifact_sessions WHERE id = 'selected'",
    ['built-summary'] as const,
  ],
  ['all data', '', [] as const],
])(
  'deleting %s still removes kept research, not what was built elsewhere',
  (_, sql, kept) =>
    withSavedReports(
      async f => {
        await saveResearch(f);
        await deleteInApp(f);
      },
      async opened => {
        await expectShown(opened);
        if (sql) await opened.database.execute(sql);
        else await opened.repository.deleteAllLocalData();
        await expectRemoved(opened, kept);
      },
    ),
);

test('a deletion that has only started stops running work, keeps what is saved on display and closes the research to a model', () =>
  withSavedReports(
    async f => {
      const { source } = await saveResearch(f);
      await f.save(
        'running',
        { sources: [source], citations: [source.reference] },
        false,
      );
      await f.db.execute(
        "INSERT INTO conversation_tool_events VALUES ('selected', 'message', 'time', 'run', 'call', '{}')",
      );
      await f.db.execute(
        "INSERT INTO conversation_tool_dependencies VALUES ('read', 'selected', 'run', 'call', 'generated_research', 'research-1')",
      );
      await f.db.execute(
        "INSERT INTO agent_memory_removed_sources VALUES ('inside')",
      );
    },
    async opened => {
      const { rows } = await opened.database.execute(
        "SELECT id FROM conversation_artifacts WHERE id = 'running' UNION ALL SELECT call_id FROM conversation_tool_events",
      );
      expect(rows).toEqual([]);
      await expectShown(opened);
      expect(await opened.research.read(1)).toBeNull();
    },
  ));

test('research deleted by the earlier rule is not brought back', () =>
  withSavedReports(
    async (f: Fixture) => {
      const name = 'research_input_health_observation_delete';
      await saveResearch(f);
      await f.db.execute(`DROP TRIGGER ${name}`);
      await f.db.execute(
        // That build removed what was built on the research along with it.
        `CREATE TRIGGER ${name} AFTER DELETE ON health_observations BEGIN
        DELETE FROM conversation_artifacts WHERE id IN ('report', 'chat');
        DELETE FROM symptom_summary_runs WHERE id = 'built-summary';
        DELETE FROM research_artifacts WHERE id IN (SELECT artifact_id FROM research_artifact_sources WHERE record_id = OLD.id); END`,
      );
      await deleteInApp(f);
    },
    async opened => {
      await expectRemoved(opened);
      const { rows } = await opened.database.execute(
        "SELECT sql FROM sqlite_master WHERE name = 'research_input_health_observation_delete'",
      );
      expect(rows[0]?.sql).toContain('saved_report_source_edits');
    },
  ));
