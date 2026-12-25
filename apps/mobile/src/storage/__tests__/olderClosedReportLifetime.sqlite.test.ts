import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/unlockedDevice';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createArchivedCitationService } from '../../aiFeatures/integration/archivedCitationService';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { listRecentMaterial } from '../../generatedReports/catalog';
import { createInferenceConsentStorage } from '../inferenceConsentStorage';
import {
  advanceRecentSummaryIndex,
  installRecentSummaryIndex,
  recentSummaryFill,
  recentSummaryTable,
} from '../recentSummaryCatalogIndex';
import { setupSavedReportSourceEdits } from '../savedReportSourceEdits';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';
import {
  bodies,
  closeInOlderBuild,
  closures,
  edit,
  expectOpen,
  receipts,
  standalone,
  text,
} from '../testSupport/olderClosedReports';
import { restoreOlderReportFormat } from '../testSupport/olderReportFormat';
import {
  savedAt,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';

test('the links of an opened result follow the current record', () =>
  withSavedReports(
    async f => {
      // A summary that also cites the record itself, not only its period.
      const [section] = f.saved.analysis.hypotheses;
      await f.summaryStorage.append({
        ...f.saved,
        id: 'cited-summary',
        sources: [...f.saved.sources, f.personal],
        analysis: {
          ...f.saved.analysis,
          hypotheses: [
            { ...section!, supportingEvidence: [f.personal.reference] },
          ],
        },
      });
      await f.save('cited-card', {
        providerId: 'synthetic',
        modelId: 'synthetic',
        healthSummary: { summaryId: 'cited-summary', window },
      });
      await restoreOlderReportFormat(f.db);
      await edit(f);
    },
    async opened => {
      await opened.summaries.prepareRetentionGuards();
      const shown = async () =>
        JSON.stringify(await opened.conversation('cited-card'));
      const archive = createArchivedCitationService(async () => opened.data);
      const [row] = (
        await opened.database.execute(
          "SELECT result_json FROM symptom_summary_runs WHERE id = 'cited-summary'",
        )
      ).rows;
      const tap = async () => {
        const { signal } = new AbortController();
        const link = await archive.resolve(
          {
            sessionId: 'selected',
            sessionVersion: 0,
            turnId: 'cited-card',
            createdAt: savedAt,
            summary: {
              id: 'cited-summary',
              revision: fingerprint(JSON.parse(String(row!.result_json))),
            },
          },
          0,
          signal,
        );
        return link?.kind === 'detail'
          ? archive.read(link.owner, link.reference, signal)
          : null;
      };
      expect(await shown()).toContain(text);
      expect(await tap()).toMatchObject({
        status: 'available',
        document: {
          records: [{ record: { id: 'inside' } }],
        },
      });
      await opened.repository.delete('health_observation', 'inside');
      expect(await shown()).toContain(text);
      expect(await tap()).toEqual({
        status: 'missing',
      });
      expect(
        await opened.repository.get('health_observation', 'inside'),
      ).toBeNull();
    },
  ));

test('another account, withdrawn consent and erased data act as for any saved result', () =>
  withSavedReports(closeInOlderBuild, async opened => {
    await expectOpen(opened);
    // Consent covers sending data out, never the text that is already here.
    await createInferenceConsentStorage(opened.database).clear();
    await expectOpen(opened);
    opened.state.owner = false;
    await expect(opened.records('health-summary')).rejects.toThrow();
    opened.state.owner = true;
    await opened.repository.deleteAllLocalData();
    for (const id of standalone)
      expect(await opened.records(id)).toBe('not listed');
    expect(await listRecentMaterial(opened.database)).toEqual([]);
  }));

test('only the first opening writes, so a later rewrite stays closed', () =>
  withSavedReports(closeInOlderBuild, async opened => {
    await expectOpen(opened);
    await opened.database.execute(
      "UPDATE symptom_summary_runs SET result_json = json_set(result_json, '$.modelName', 'Rewritten') WHERE id = 'health-summary'",
    );
    await opened.database.transaction(setupSavedReportSourceEdits);
    expect(await receipts(opened.database)).toEqual(['standalone-possibility']);
    expect(await opened.records('health-summary')).toBe(
      'listed as unavailable',
    );
  }));

test('an opening that fails changes nothing, and the next one opens the results', () =>
  withSavedReports(async f => {
    await closeInOlderBuild(f);
    const saved = await bodies(f.db);
    const schema = async () =>
      (await f.db.execute('SELECT name, sql FROM sqlite_master ORDER BY name'))
        .rows;
    await f.db.execute(
      `CREATE TABLE saved_report_source_edits (
          report_kind TEXT NOT NULL, report_id TEXT NOT NULL, closed INTEGER NOT NULL,
          PRIMARY KEY (report_kind, report_id, closed)) WITHOUT ROWID`,
    );
    await f.db.execute(
      "CREATE TRIGGER synthetic_failure BEFORE INSERT ON saved_report_source_edits BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END",
    );
    const before = await schema();
    await expect(
      createSymptomSummaryStorage(f.db).prepareRetentionGuards(),
    ).rejects.toThrow('synthetic failure');
    expect(await schema()).toEqual(before);
    expect(await bodies(f.db)).toEqual(saved);
    await f.db.execute('DROP TRIGGER synthetic_failure');
  }, expectOpen));

test('a database without saved summaries waits until they can exist', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  const opened = async () =>
    (
      await database.execute(
        "SELECT 1 FROM sqlite_master WHERE name = 'older_saved_report_closures_opened_v2'",
      )
    ).rows.length;
  try {
    await database.transaction(setupSavedReportSourceEdits);
    expect(await opened()).toBe(0);
    await database.execute(
      'CREATE TABLE conversation_invalid_summaries (id TEXT PRIMARY KEY NOT NULL)',
    );
    await database.execute(
      'CREATE TABLE symptom_summary_runs (id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL, model_name TEXT NOT NULL, result_json TEXT NOT NULL)',
    );
    await database.transaction(setupSavedReportSourceEdits);
    expect(await opened()).toBe(1);
  } finally {
    close();
  }
});

test("an earlier build's recent list is rebuilt with the results it left out", () =>
  withSavedReports(
    async f => {
      await closures.find(([reason]) => reason === 'an unverified period')![1](
        f,
      );
      await f.db.transaction(installRecentSummaryIndex);
      // The same objects under the number that the earlier build used.
      const { rows } = await f.db.execute(
        "SELECT type, name, sql FROM sqlite_master WHERE name LIKE 'recent_summary_catalog%_v7%' AND sql IS NOT NULL ORDER BY type = 'trigger', type = 'index'",
      );
      for (const { type, name } of [...rows].reverse())
        await f.db.execute(`DROP ${String(type)} ${String(name)}`);
      for (const { sql } of rows)
        await f.db.execute(String(sql).replaceAll('_v7', '_v6'));
    },
    async ({ database, summaries }) => {
      await summaries.prepareRetentionGuards();
      await database.transaction(installRecentSummaryIndex);
      const { rows } = await database.execute(
        "SELECT name FROM sqlite_master WHERE name LIKE 'recent_summary_catalog%_v6%'",
      );
      expect(rows).toEqual([]);
      while (
        !(
          await database.execute(
            `SELECT 1 FROM ${recentSummaryFill} WHERE ready = 1`,
          )
        ).rows.length
      )
        await database.transaction(async tx => {
          await advanceRecentSummaryIndex(tx, () => true);
        });
      const listed = await database.execute(
        `SELECT id FROM ${recentSummaryTable} ORDER BY id`,
      );
      expect(listed.rows.map(row => row.id)).toEqual(standalone);
    },
  ));
