import '../../../test-support/mocks/conversationExecution';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { listRecentMaterial } from '../../generatedReports/catalog';
import { bookmarksKeptForDisplayOnly } from '../savedReportSourceEdits';
import {
  bodies,
  edit,
  expectOpen,
  text,
} from '../testSupport/olderClosedReports';
import { restoreOlderReportFormat } from '../testSupport/olderReportFormat';
import type { Fixture } from '../testSupport/savedResearchOverOneRecord';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';

type Opened = Parameters<Parameters<typeof withSavedReports>[1]>[0];
const reports = ['health-summary', 'standalone-possibility'];
const saveCard = (f: Fixture) =>
  f.save('card', {
    providerId: 'synthetic',
    modelId: 'synthetic',
    healthSummary: { summaryId: 'health-summary', window },
  });

/** Builds before the input list saved only the citations of a result. They
 * also had no revision ledger, so this is not a rewrite. */
async function forgetInputs(f: Fixture) {
  await f.db.execute('DROP TRIGGER summary_parent_revision_changed');
  await f.db.execute('DROP TRIGGER conversation_summary_changed');
  await f.db.execute(
    "UPDATE symptom_summary_runs SET result_json = json_remove(result_json, '$.inputLineage')",
  );
  await f.db.execute('DELETE FROM generated_summary_catalog_revisions');
  await f.db.execute('DELETE FROM conversation_invalid_summaries');
  await f.db.execute('DELETE FROM standalone_summary_body_receipts');
}

const symptomAt = '2026-10-02T00:00:00.000Z';
/** A deletion that was started, with the symptom's own row still here. */
async function startSymptomDeletion(f: Fixture) {
  await f.repository.put('symptom_entry', {
    id: 'symptom',
    description: 'Synthetic symptom',
    status: 'active',
    effectiveAt: symptomAt,
    recordedAt: symptomAt,
    ingestedAt: symptomAt,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  });
  await f.db.execute("INSERT INTO legacy_symptom_deleted VALUES ('symptom')");
}

const cases: [string, (f: Fixture) => Promise<unknown>][] = [
  [
    'inputs that are not fully known',
    async f => {
      await saveCard(f);
      await forgetInputs(f);
    },
  ],
  [
    'unknown inputs and a source that an earlier build saw change',
    async f => {
      await saveCard(f);
      await forgetInputs(f);
      await restoreOlderReportFormat(f.db);
      await edit(f);
    },
  ],
  [
    'unknown inputs and a source that was deleted',
    async f => {
      await saveCard(f);
      await forgetInputs(f);
      await f.repository.delete('health_observation', f.inside.id);
    },
  ],
  [
    'the pending deletion of a symptom in its period',
    async f => {
      await saveCard(f);
      for (const id of reports)
        await f.db.execute(
          "INSERT INTO symptom_summary_periods SELECT ?, 'symptoms', from_key, to_key FROM symptom_summary_periods WHERE summary_id = 'health-summary' LIMIT 1",
          [id],
        );
      await startSymptomDeletion(f);
    },
  ],
  [
    'the pending deletion of a symptom behind a reviewed memory',
    async f => {
      await saveCard(f);
      await f.db.execute(
        'INSERT INTO agent_memory_records (id, record_json) VALUES (?, ?)',
        [
          'memory',
          JSON.stringify({
            meta: { provenance: { sourceIds: ['symptom'] } },
          }),
        ],
      );
      for (const id of reports)
        await f.db.execute(
          "INSERT INTO symptom_summary_sources VALUES (?, 'reviewed_memory', 'memory')",
          [id],
        );
      await startSymptomDeletion(f);
    },
  ],
];

async function expectUnusable(opened: Opened) {
  const { signal } = new AbortController();
  const tool = await opened.data.summaryArtifactDiscovery!(
    new LocalEvidenceReferenceRegistry(),
  );
  const { items } = await tool.search({ query: '심박수', limit: 20, signal });
  expect(items).toEqual([]);
  for (const id of reports) expect(await tool.read(id, signal)).toBeNull();
  // Neither its own bookmark nor the answer that shows it can be attached.
  const pins = [
    { kind: 'health_summary', id: 'card' },
    { kind: 'disease_possibilities', id: 'standalone-possibility' },
  ];
  expect(
    [...(await bookmarksKeptForDisplayOnly(opened.database, pins))].sort(),
  ).toEqual(['card', 'standalone-possibility']);
}

test.each(cases)('a saved result with %s opens as saved', (_reason, close) => {
  let saved: Awaited<ReturnType<typeof bodies>>;
  return withSavedReports(
    async f => {
      await close(f);
      saved = await bodies(f.db);
    },
    async opened => {
      await expectOpen(opened);
      expect(await bodies(opened.database)).toEqual(saved);
      await expectUnusable(opened);
    },
  );
});

test('a pending symptom deletion does not take displayed results away, before or after it ends', () =>
  withSavedReports(cases[3]![1], async opened => {
    await expectOpen(opened);
    await opened.repository.delete('symptom_entry', 'symptom');
    await expectOpen(opened);
  }));

test('a result that is rewritten after it was saved does not open', () =>
  withSavedReports(saveCard, async opened => {
    await opened.database.execute(
      "UPDATE symptom_summary_runs SET result_json = json_remove(result_json, '$.inputLineage')",
    );
    for (const id of reports)
      expect(await opened.records(id)).toBe('listed as unavailable');
    const recent = await listRecentMaterial(opened.database);
    for (const id of reports)
      expect(recent.map(row => row.id)).not.toContain(id);
  }));

test('a result with unknown inputs that the person deletes is not brought back', () =>
  withSavedReports(cases[0]![1], async opened => {
    await expectOpen(opened);
    await opened.database.execute(
      "DELETE FROM symptom_summary_runs WHERE id = 'health-summary'",
    );
    expect(await opened.records('health-summary')).toBe('not listed');
    expect(JSON.stringify(await opened.conversation('card'))).not.toContain(
      text,
    );
    const recent = await listRecentMaterial(opened.database);
    expect(recent.map(row => row.id)).not.toContain('health-summary');
  }));
