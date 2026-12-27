import '../../../test-support/mocks/conversationExecution';
import { suppressExplicitlyRemovedHistory } from '../conversationHistoryDisplayAncestorFence';
import { edit } from '../testSupport/olderClosedReports';
import { restoreOlderReportFormat } from '../testSupport/olderReportFormat';
import {
  expectShown,
  generated,
  openRecordLink,
  saveResearch,
  type Fixture,
} from '../testSupport/savedResearchOverOneRecord';
import {
  savedAnswer,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';

type Opened = Parameters<Parameters<typeof withSavedReports>[1]>[0];

/** Neither the research nor the answers that show it reach a new request. */
async function expectResearchUnusable({ research, data, storage }: Opened) {
  expect(await research.read(1)).toBeNull();
  const catalog = await data.researchArtifactDiscovery!();
  expect(await catalog.read('research-1')).toBeNull();
  expect((await catalog.search({ query: '', limit: 10 })).items).toEqual([]);
  for (const id of ['report', 'chat'])
    expect(await storage.read(id).catch(() => null)).toBeNull();
}

const quarantine = (f: Fixture) =>
  f.db.execute("UPDATE research_period_policy SET status = 'quarantined'");

test.each([
  ['a period that could not be verified', quarantine],
  [
    'inputs that are not fully known',
    async (f: Fixture) => {
      // An earlier build saved the row like this; it was not rewritten later.
      for (const name of [
        'research_artifact_update_descendants',
        'saved_report_edits_research_update',
      ])
        await f.db.execute(`DROP TRIGGER ${name}`);
      await f.db.execute(
        "UPDATE research_artifacts SET snapshot_json = json_remove(snapshot_json, '$.inputLineage')",
      );
    },
  ],
])('a link opens saved research with %s', (_reason, close) =>
  withSavedReports(
    async f => {
      await saveResearch(f);
      await close(f);
    },
    async opened => {
      await expectShown(opened);
      expect((await openRecordLink(opened)).source).toMatchObject({
        status: 'available',
        document: { records: [{ record: { id: 'inside' } }] },
      });
      await expectResearchUnusable(opened);
      await opened.repository.delete('health_observation', 'inside');
      await expectShown(opened);
      expect((await openRecordLink(opened)).source).toEqual({
        status: 'missing',
      });
    },
  ),
);

test('rewritten or removed research with an unverified period stays closed', () =>
  withSavedReports(
    async f => {
      await saveResearch(f);
      await quarantine(f);
      await f.db.execute(
        "UPDATE research_artifacts SET snapshot_json = json_set(snapshot_json, '$.generatedText', 'Rewritten')",
      );
    },
    async opened => {
      expect(await opened.research.readSaved(1)).toBeNull();
      await opened.research.remove(1);
      expect(await opened.research.readSaved(1)).toBeNull();
    },
  ));

/** An ordinary answer that was built only on the saved summary. */
async function saveBuiltAnswer(f: Fixture) {
  const source = generated(
    'generated_summary',
    'health-summary',
    'symptom_summary',
    await f.summaryStorage.read('health-summary'),
  );
  await f.save('built', {
    answer: savedAnswer,
    sources: [source],
    citations: [source.reference],
  });
}

test('an answer stays on display when the result it was built on was closed without a receipt', () =>
  withSavedReports(
    async f => {
      await saveBuiltAnswer(f);
      await edit(f);
      // An earlier build closed the result again, which took its receipt.
      await f.db.execute(
        "DELETE FROM saved_report_source_edits WHERE report_id = 'health-summary'",
      );
    },
    async opened => {
      expect(await opened.conversation('built')).toMatchObject({
        answer: savedAnswer,
      });
      // The closed result itself stays closed, and the answer serves nothing
      // new.
      expect(await opened.tapFirstSource('built')).toEqual({
        status: 'unavailable',
      });
      expect(await opened.storage.read('built').catch(() => null)).toBeNull();
      expect(
        await suppressExplicitlyRemovedHistory(
          opened.database,
          ['built'],
          true,
        ),
      ).toEqual(['built']);
    },
  ));

test('an answer from an earlier build opens for display only', () =>
  withSavedReports(
    async f => {
      await saveBuiltAnswer(f);
      await restoreOlderReportFormat(f.db);
      await f.db.execute(
        "INSERT INTO conversation_invalid_summaries VALUES ('health-summary')",
      );
    },
    async opened => {
      expect(await opened.conversation('built')).toMatchObject({
        answer: savedAnswer,
      });
      const { rows } = await opened.database.execute(
        "SELECT closed FROM saved_report_source_edits WHERE report_kind = 'generated_conversation' AND report_id = 'built'",
      );
      expect(rows).toEqual([{ closed: 1 }]);
      expect(await opened.storage.read('built').catch(() => null)).toBeNull();
    },
  ));

test('an answer whose parent result an earlier build removed is not brought back', () =>
  withSavedReports(
    async f => {
      await saveBuiltAnswer(f);
      // An earlier build recorded no receipt with that removal.
      await f.db.execute('DROP TRIGGER conversation_summary_removed');
      await f.db.execute('DROP TRIGGER summary_generated_parent_removed');
      await f.db.execute(
        "DELETE FROM symptom_summary_runs WHERE id = 'health-summary'",
      );
    },
    async opened =>
      expect(await opened.conversation('built').catch(() => null)).toBeNull(),
  ));
