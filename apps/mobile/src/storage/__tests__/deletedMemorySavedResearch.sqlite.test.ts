import '../../../test-support/mocks/conversationExecution';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { memoryMadeFromRecord } from '../testSupport/memoryMadeFromRecord';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';
import {
  expectClosed,
  expectRemoved,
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

test.each(['removeMemory', 'forget'] as const)(
  'deleting only the memory still removes research that cites it (%s)',
  way =>
    withSavedReports(
      async f => {
        const made = await saveResearchOnMemory(f, 'source_record');
        expect(await made[way]()).toBe(true);
        // Deleting the recording afterwards brings nothing back.
        await made.removeRecording();
      },
      opened => expectRemoved(opened),
    ),
);

test('deleting an earlier AI result still removes research that cites it', () =>
  withSavedReports(
    async f => {
      await saveResearch(f);
      await f.db.execute(
        "INSERT INTO research_artifact_sources VALUES (1, 'generated_summary', 'health-summary')",
      );
      await f.db.execute(
        "DELETE FROM symptom_summary_runs WHERE id = 'health-summary'",
      );
    },
    opened => expectRemoved(opened),
  ));
