import '../../../test-support/mocks/conversationExecution';
import { audioSource } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { commonObservationRecordId } from '../../healthkit/commonObservations/mapper';
import { syncCommonObservationChanges } from '../../healthkit/commonObservations/sync';
import {
  healthKit,
  page,
} from '../../healthkit/commonObservations/testSupport/sync';
import {
  otherRecord as other,
  saveReportOverTwoRecords as saveOverTwoRecords,
} from '../testSupport/savedReportOverTwoRecords';
import {
  savedAnswer,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';

type Fixture = Parameters<Parameters<typeof withSavedReports>[0]>[0];
type Reopened = Parameters<Parameters<typeof withSavedReports>[1]>[0];

const conversations = ['typed', 'legacy', 'visit'];
const savedText = {
  typed: 'First',
  legacy: 'First',
  'standalone-possibility': 'Saved possibility text',
  'health-summary': '심박수 128 count/min 기록이 있어요.',
};
const sampleId = 'synthetic-sample';
const deleteInApp = (f: Fixture) =>
  f.repository.delete('health_observation', f.inside.id);
/** The importer's own path for a sample that Apple Health reports as gone. */
async function deleteBySync(f: Fixture) {
  const result = await syncCommonObservationChanges({
    feature: 'heartRate',
    repository: f.repository,
    now: () => '2026-10-06T00:00:00Z',
    healthKit: healthKit([
      page({ deletedSampleIds: [sampleId], cursor: 'after-deletion' }),
    ]),
  });
  expect(result.deleted).toBe(1);
}
const ways: [string, (f: Fixture) => Promise<unknown>, string][] = [
  ['the person', deleteInApp, 'inside'],
  [
    'Apple Health sync',
    deleteBySync,
    commonObservationRecordId('heartRate', sampleId),
  ],
  [
    'the person after it was added again',
    async f => {
      await deleteInApp(f);
      await f.repository.put('health_observation', f.inside);
      await deleteInApp(f);
    },
    'inside',
  ],
];

async function expectSavedText(opened: Reopened) {
  for (const [id, text] of Object.entries(savedText))
    expect(await opened.records(id)).toContain(text);
  for (const id of conversations)
    expect(await opened.conversation(id)).toMatchObject({
      answer: savedAnswer,
    });
  expect(await opened.overviewPossibility()).toBe('typed');
}

test.each(ways)(
  'every saved report opens as saved after its record is deleted by %s',
  (_way, remove, recordId) =>
    withSavedReports(
      async f => {
        await saveOverTwoRecords(f);
        await remove(f);
      },
      async opened => {
        await expectSavedText(opened);
        // Only the deleted record's own link says that it is gone.
        for (const id of [...conversations, 'two-records'])
          expect(await opened.tapFirstSource(id)).toEqual({
            status: 'missing',
          });
        expect(await opened.tapFirstSource('two-records', 1)).toMatchObject({
          status: 'available',
          document: { records: [{ record: { id: other.id } }] },
        });
        expect(
          await opened.repository.get('health_observation', recordId),
        ).toBeNull();
        expect(opened.unopened).not.toHaveBeenCalled();
      },
      recordId,
    ),
);

test.each(ways)(
  'a report kept after a deletion by %s is closed to models, tools and reuse',
  (_way, remove, recordId) =>
    withSavedReports(
      remove,
      async opened => {
        const registry = new LocalEvidenceReferenceRegistry();
        const { signal } = new AbortController();
        const answers =
          await opened.data.conversationArtifactDiscovery!(registry);
        for (const id of conversations) {
          expect(await opened.storage.read(id).catch(() => null)).toBeNull();
          expect(await answers.read(id).catch(() => null)).toBeNull();
        }
        const summaries = await opened.data.summaryArtifactDiscovery!(registry);
        for (const id of ['standalone-possibility', 'health-summary'])
          expect(await summaries.read(id, signal)).toBeNull();
        expect(
          await summaries.search({ query: '', limit: 20, signal }),
        ).toMatchObject({ items: [] });
      },
      recordId,
    ),
);

// A symptom, a document or recording, a manual note and a meal each have their
// own deletion rules beside the ones for a health observation.
test.each([
  'symptom_entry',
  'source_record',
  'manual_history',
  'meal_record',
] as const)('saved reports outlive a deleted %s', kind =>
  withSavedReports(
    async f => {
      const id = `synthetic-${kind}`;
      const at = '2026-10-01T02:00:00.000Z';
      if (kind === 'symptom_entry')
        await f.repository.put(kind, {
          id,
          description: 'Synthetic symptom',
          status: 'active',
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
          provenance: { origin: 'user_reported', sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' },
        });
      else if (kind === 'source_record')
        await f.repository.put(kind, audioSource(id));
      else if (kind === 'meal_record')
        await f.db.execute(
          "INSERT INTO meal_entries (id, effective_at, local_date, ingested_at, payload_json) VALUES (?, ?, '2026-10-01', ?, '{}')",
          [id, at, at],
        );
      else
        await f.db.execute(
          "INSERT INTO manual_history_entries (id, entry_kind, date_known, recorded_at, ingested_at, payload_json) VALUES (?, 'note', 0, ?, ?, '{}')",
          [id, at, at],
        );
      for (const report of conversations)
        await f.db.execute(
          'INSERT INTO conversation_artifact_sources VALUES (?, ?, ?)',
          [report, kind, id],
        );
      for (const report of ['standalone-possibility', 'health-summary'])
        await f.db.execute(
          'INSERT INTO symptom_summary_sources VALUES (?, ?, ?)',
          [report, kind, id],
        );
      if (kind === 'symptom_entry') await f.repository.delete(kind, id);
      else if (kind === 'source_record')
        await f.repository.sourceRecords.delete(id);
      else if (kind === 'meal_record')
        await f.db.execute('DELETE FROM meal_entries WHERE id = ?', [id]);
      else
        await f.db.execute('DELETE FROM manual_history_entries WHERE id = ?', [
          id,
        ]);
    },
    async opened => {
      await expectSavedText(opened);
      for (const id of ['typed', 'visit'])
        expect(await opened.storage.read(id).catch(() => null)).toBeNull();
    },
  ),
);

test('deleting a kept report, its conversation or all data still removes it', () =>
  withSavedReports(deleteInApp, async opened => {
    const left = async () => {
      const { rows } = await opened.database.execute(
        `SELECT id FROM conversation_artifacts UNION ALL SELECT id FROM symptom_summary_runs
         UNION ALL SELECT report_id FROM saved_report_source_edits`,
      );
      return new Set(rows.map(row => row.id));
    };
    await opened.database.execute(
      "DELETE FROM symptom_summary_runs WHERE id = 'health-summary'",
    );
    expect(await opened.records('health-summary')).toBe('not listed');
    expect(await opened.records('typed')).toContain('First');
    await opened.storage.deleteSession('selected');
    for (const id of conversations) {
      await expect(opened.conversation(id)).rejects.toThrow();
      expect(await opened.records(id)).toBe('not listed');
    }
    expect(await opened.overviewPossibility()).toBeUndefined();
    expect(await left()).toEqual(new Set(['standalone-possibility']));
    await opened.repository.deleteAllLocalData();
    expect(await left()).toEqual(new Set());
  }));

test('another owner cannot read a kept report', () =>
  withSavedReports(deleteInApp, async opened => {
    opened.state.owner = false;
    await expect(opened.records('typed')).rejects.toThrow();
    await expect(opened.conversation('typed')).rejects.toThrow();
  }));

test('an existing database gets the new rule, and a report deleted by the old one stays deleted', () => {
  const rules = {
    conversation_source_removed_health_observation:
      'DELETE FROM conversation_artifacts WHERE id IN (SELECT artifact_id FROM conversation_artifact_sources WHERE record_id = OLD.id)',
    summary_source_deleted_health_observation:
      'DELETE FROM symptom_summary_runs WHERE id IN (SELECT summary_id FROM symptom_summary_sources WHERE record_id = OLD.id)',
  };
  return withSavedReports(
    async f => {
      for (const [name, body] of Object.entries(rules)) {
        await f.db.execute(`DROP TRIGGER ${name}`);
        await f.db.execute(
          `CREATE TRIGGER ${name} AFTER DELETE ON health_observations BEGIN ${body}; END`,
        );
      }
      await saveOverTwoRecords(f);
      await f.repository.delete('health_observation', other.id);
    },
    async opened => {
      expect(await opened.records('two-records')).toBe('not listed');
      expect(await opened.conversation('two-records')).toBeNull();
      // The app installs the summary rules before it hands out its records.
      await opened.summaries.list();
      await opened.repository.delete('health_observation', 'inside');
      await expectSavedText(opened);
    },
  );
});
