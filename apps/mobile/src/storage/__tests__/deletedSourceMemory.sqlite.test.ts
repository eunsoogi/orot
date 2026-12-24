import '../../../test-support/mocks/conversationExecution';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import {
  memoryMadeFromRecord,
  openMemory,
  recordRemovals,
} from '../testSupport/memoryMadeFromRecord';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { setupUserStatementMemoryGuards } from '../userStatementMemoryGuards';
import {
  savedAnswer,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));
jest.mock('../secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));

type Fixture = Parameters<Parameters<typeof withSavedReports>[0]>[0];
type Reopened = Parameters<Parameters<typeof withSavedReports>[1]>[0];
type Made = Awaited<ReturnType<typeof memoryMadeFromRecord>>;

const answers = ['typed', 'legacy', 'visit'];
const summaries = ['standalone-possibility', 'health-summary'];

/** One more answer that also links to the memory and to the recording. */
async function saveReportWithLinks(f: Fixture, made: Made) {
  const [{ text, meta }] = await new SqlCipherAgentMemoryStorage(
    f.db,
  ).listRecords();
  const recording = await f.repository.get('source_record', made.recordId);
  const added = (
    [
      ['reviewed_memory', made.memoryId, fingerprint({ text, meta })],
      ['source_record', made.recordId, fingerprint(recording)],
    ] as const
  ).map(([kind, id, revision]) => ({
    reference: {
      ...f.personal.reference,
      sourceId: id,
      evidenceId: id,
      sourceRevision: revision,
      evidenceRevision: revision,
    },
    records: [{ kind, id, revision }],
  }));
  const sources = [f.personal, ...added];
  await f.save('links', {
    answer: savedAnswer,
    entryIntent: 'possibilities',
    sources,
    citations: sources.map(source => source.reference),
  });
}

/** Let every saved report cite the memory, and its record unless `only`. */
async function cite(f: Fixture, made: Made, kind: string, only = false) {
  for (const [record, id] of [
    ['reviewed_memory', made.memoryId],
    ...(only ? [] : [[kind, made.recordId]]),
  ])
    for (const [table, reports] of [
      ['conversation_artifact_sources', answers],
      ['symptom_summary_sources', summaries],
    ] as const)
      for (const report of reports)
        await f.db.execute(`INSERT INTO ${table} VALUES (?, ?, ?)`, [
          report,
          record!,
          id!,
        ]);
}

async function expectKept(opened: Reopened) {
  for (const id of answers)
    expect(await opened.conversation(id)).toMatchObject({
      answer: savedAnswer,
    });
  for (const [id, text] of [
    ['typed', 'First'],
    ['legacy', 'First'],
    ['standalone-possibility', 'Saved possibility text'],
    ['health-summary', '심박수 128 count/min 기록이 있어요.'],
  ] as const)
    expect(await opened.records(id)).toContain(text);
  expect(await opened.overviewPossibility()).toBe('typed');
  expect(opened.unopened).not.toHaveBeenCalled();
  // Kept for display only: no strict, search or tool read gets one.
  for (const id of ['typed', 'visit'])
    expect(await opened.storage.read(id).catch(() => null)).toBeNull();
  const discovery = await opened.data.summaryArtifactDiscovery!(
    new LocalEvidenceReferenceRegistry(),
  );
  const { signal } = new AbortController();
  expect(
    await discovery.search({ query: '', limit: 20, signal }),
  ).toMatchObject({ items: [] });
}

const memories = async (opened: Reopened) =>
  (await opened.database.execute('SELECT id FROM agent_memory_records')).rows;

test.each([
  ['the recording and its memory', false],
  ['only the memory', true],
])('reports that cite %s outlive the deleted recording', (_cited, only) =>
  withSavedReports(
    async f => {
      const made = await memoryMadeFromRecord(
        f.db,
        f.repository,
        'source_record',
      );
      await cite(f, made, 'source_record', only);
      await saveReportWithLinks(f, made);
      expect(await made.removeRecording()).toMatchObject({
        sourceDeleted: true,
        memoriesDeleted: 0,
      });
    },
    async opened => {
      await expectKept(opened);
      // A later opening audits missing sources again and changes nothing.
      await opened.summaries.list();
      await expectKept(opened);
      // The memory stays for the person, and no result or tool reads it.
      expect(await memories(opened)).toHaveLength(1);
      expect(await opened.data.loadMemoryRecords!()).toEqual([]);
      // Only the links to the memory and the recording say that they are gone.
      expect(await opened.tapFirstSource('links')).toMatchObject({
        status: 'available',
      });
      for (const ordinal of [1, 2])
        expect(await opened.tapFirstSource('links', ordinal)).toEqual({
          status: 'missing',
        });
    },
  ),
);

test('reports that cite a typed note and its memory outlive the deleted note', () =>
  withSavedReports(
    async f => {
      const made = await memoryMadeFromRecord(
        f.db,
        f.repository,
        'manual_history',
      );
      // The app installs this cleanup with the first memory made from a note.
      await setupUserStatementMemoryGuards(f.db);
      await cite(f, made, 'manual_history');
      await f.db.execute('DELETE FROM manual_history_entries WHERE id = ?', [
        made.recordId,
      ]);
    },
    async opened => {
      await expectKept(opened);
      expect(await memories(opened)).toEqual([]);
    },
  ));

test.each(['removeMemory', 'forget', 'hideMemory'] as const)(
  'reports that cite a memory outlive it when the person deletes only the memory (%s)',
  way =>
    withSavedReports(
      async f => {
        const made = await memoryMadeFromRecord(
          f.db,
          f.repository,
          'source_record',
        );
        await cite(f, made, 'source_record');
        await saveReportWithLinks(f, made);
        await made[way]();
      },
      async opened => {
        await expectKept(opened);
        await opened.summaries.list();
        await expectKept(opened);
        // The memory stays deleted. Its link says so, and the others open.
        expect(await opened.data.loadMemoryRecords!()).toEqual([]);
        for (const [ordinal, status] of [
          'available',
          'missing',
          'available',
        ].entries())
          expect(await opened.tapFirstSource('links', ordinal)).toMatchObject({
            status,
          });
      },
    ),
);

test.each(['removeRecording', 'removeMemory'] as const)(
  'an existing database gets the new rule for a deleted memory (%s)',
  way =>
    withSavedReports(
      async f => {
        const made = await memoryMadeFromRecord(
          f.db,
          f.repository,
          'source_record',
        );
        await cite(f, made, 'source_record');
        for (const [name, body] of [
          [
            'summary_memory_deleted',
            "DELETE FROM symptom_summary_runs WHERE id IN (SELECT summary_id FROM symptom_summary_sources WHERE record_kind = 'reviewed_memory' AND record_id = OLD.id)",
          ],
          [
            'conversation_source_removed_reviewed_memory',
            "DELETE FROM conversation_artifacts WHERE id IN (SELECT artifact_id FROM conversation_artifact_sources WHERE record_kind = 'reviewed_memory' AND record_id = OLD.id)",
          ],
        ]) {
          await f.db.execute(`DROP TRIGGER ${name}`);
          await f.db.execute(
            `CREATE TRIGGER ${name} AFTER DELETE ON agent_memory_records BEGIN ${body}; END`,
          );
        }
      },
      async opened => {
        // The app installs the rules before it hands out its records.
        await opened.summaries.list();
        const [{ id }] = await new SqlCipherAgentMemoryStorage(
          opened.database,
        ).listRecords();
        await recordRemovals(
          opened.database,
          opened.repository,
          await openMemory(opened.database),
          id,
        )[way]();
        expect(await memories(opened)).toHaveLength(
          way === 'removeRecording' ? 1 : 0,
        );
        await expectKept(opened);
      },
    ),
);
