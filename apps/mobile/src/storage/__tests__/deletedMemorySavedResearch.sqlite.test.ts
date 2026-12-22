import '../../../test-support/mocks/conversationExecution';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { memoryMadeFromRecord } from '../testSupport/memoryMadeFromRecord';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';
import {
  expectClosed,
  expectShown,
  openRecordLink,
  saveResearch,
  type Fixture,
} from '../testSupport/savedResearchOverOneRecord';
import { setupUserStatementMemoryGuards } from '../userStatementMemoryGuards';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));
jest.mock('../secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));

/** Research on the shared record and on a memory made from another one. */
async function saveResearchOnMemory(
  f: Fixture,
  kind: 'source_record' | 'manual_history',
) {
  const made = await memoryMadeFromRecord(f.db, f.repository, kind);
  const [{ text, meta }] = await new SqlCipherAgentMemoryStorage(
    f.db,
  ).listRecords();
  const revision = fingerprint({ text, meta });
  const id = made.memoryId;
  await saveResearch(f, f.personal, {
    reference: {
      ...f.personal.reference,
      sourceId: id,
      evidenceId: id,
      sourceRevision: revision,
      evidenceRevision: revision,
    },
    records: [{ kind: 'reviewed_memory', id, revision }],
  });
  return made;
}

test.each(['source_record', 'manual_history'] as const)(
  'research that cites a memory outlives it when its %s is deleted',
  kind =>
    withSavedReports(
      async f => {
        // The app installs this cleanup with the first memory from a note.
        await setupUserStatementMemoryGuards(f.db);
        const made = await saveResearchOnMemory(f, kind);
        if (kind === 'source_record')
          expect(await made.removeRecording()).toMatchObject({
            sourceDeleted: true,
            memoriesDeleted: 1,
          });
        else
          await f.db.execute(
            'DELETE FROM manual_history_entries WHERE id = ?',
            [made.recordId],
          );
      },
      async opened => {
        await expectShown(opened);
        await expectClosed(opened);
        expect(
          (await openRecordLink(opened, undefined, 'report', 1)).source,
        ).toEqual({ status: 'missing' });
        expect((await openRecordLink(opened)).source).toMatchObject({
          status: 'available',
          document: { records: [{ record: { id: 'inside' } }] },
        });
      },
    ),
);

test.each(['removeMemory', 'forget', 'hideMemory'] as const)(
  'research that cites a memory outlives it when the person deletes only the memory (%s)',
  way =>
    withSavedReports(
      async f => {
        const made = await saveResearchOnMemory(f, 'source_record');
        await made[way]();
      },
      async opened => {
        await expectShown(opened);
        await expectClosed(opened);
        expect(
          (await openRecordLink(opened, undefined, 'report', 1)).source,
        ).toEqual({ status: 'missing' });
        expect((await openRecordLink(opened)).source).toMatchObject({
          status: 'available',
        });
      },
    ),
);

test('marking a memory of unknown origin removes no answer, not even one without a completion', () =>
  withSavedReports(
    async f => {
      const made = await saveResearchOnMemory(f, 'source_record');
      const { rows } = await f.db.execute(
        "SELECT result_json FROM conversation_artifacts WHERE id = 'report'",
      );
      const { sources, citations } = JSON.parse(String(rows[0]?.result_json));
      const generatedOnly = sources.filter(
        (source: { kind?: string }) => source.kind === 'generated_research',
      );
      await f.save(
        'draft',
        {
          sources: generatedOnly,
          citations: citations.filter(
            (citation: { sourceKind: string }) =>
              citation.sourceKind === 'generated_artifact',
          ),
        },
        false,
      );
      await made.hideMemory();
    },
    async opened => {
      const { rows } = await opened.database.execute(
        "SELECT id FROM conversation_artifacts WHERE id = 'draft'",
      );
      expect(rows).toEqual([{ id: 'draft' }]);
      expect(await opened.storage.read('draft').catch(() => null)).toBeNull();
      await expectClosed(opened);
      const markers = await opened.database.execute(
        'SELECT DISTINCT marker_table FROM typed_deletion_markers',
      );
      expect(markers.rows).toEqual([{ marker_table: 'saved_agent_memory' }]);
    },
  ));
