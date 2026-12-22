import '../../../test-support/mocks/conversationExecution';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { assertConversationSummaryParent } from '../conversationSummaryParent';
import { bookmarksKeptForDisplayOnly } from '../savedReportSourceEdits';
import { revalidateSummaryArtifacts } from '../summaryArtifactRevalidation';
import {
  bodies,
  closeInOlderBuild,
  closures,
  expectOpen,
  receipts,
} from '../testSupport/olderClosedReports';
import { leavePeriodsUnverified } from '../testSupport/olderReportFormat';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';

test.each(closures)(
  'a result that an earlier build closed for %s opens as saved',
  (_reason, close) =>
    withSavedReports(close, async opened => {
      const saved = await bodies(opened.database);
      await expectOpen(opened);
      expect(await bodies(opened.database)).toEqual(saved);
    }),
);

test.each(closures)(
  'a result opened after %s stays out of models, tools and new reports',
  (_reason, close) =>
    withSavedReports(close, async opened => {
      await expectOpen(opened);
      const { signal } = new AbortController();
      const tool = await opened.data.summaryArtifactDiscovery!(
        new LocalEvidenceReferenceRegistry(),
      );
      const listed = await tool.search({ query: '', limit: 20, signal });
      expect(listed.items).toEqual([]);
      for (const row of await bodies(opened.database)) {
        const id = String(row.id);
        const saved = JSON.parse(String(row.result_json));
        const revision = fingerprint(saved);
        expect(await tool.read(id, signal)).toBeNull();
        expect(
          await revalidateSummaryArtifacts(opened.database, [{ id, revision }]),
        ).toBe(false);
        await expect(
          assertConversationSummaryParent(opened.database, opened.database, {
            kind: 'generated_summary',
            id,
            revision,
            reference: {
              ...saved.sources[0].reference,
              sourceKind: 'generated_artifact',
              locator: { kind: 'generated_artifact', type: 'symptom_summary' },
            },
          }),
        ).rejects.toThrow();
      }
      // Neither its own bookmark nor the answer that shows it can be attached.
      const pins = [
        { kind: 'health_summary', id: 'card' },
        { kind: 'disease_possibilities', id: 'standalone-possibility' },
      ];
      expect(
        [...(await bookmarksKeptForDisplayOnly(opened.database, pins))].sort(),
      ).toEqual(['card', 'standalone-possibility']);
    }),
);

test('a result that the person deleted is not brought back, before or after opening', () =>
  withSavedReports(
    async f => {
      await closeInOlderBuild(f);
      await f.db.execute(
        "DELETE FROM symptom_summary_runs WHERE id = 'health-summary'",
      );
    },
    async opened => {
      expect(await opened.records('health-summary')).toBe('not listed');
      expect(await receipts(opened.database)).toEqual([
        'standalone-possibility',
      ]);
      await opened.database.execute(
        "DELETE FROM symptom_summary_runs WHERE id = 'standalone-possibility'",
      );
      expect(await opened.records('standalone-possibility')).toBe('not listed');
      expect(await receipts(opened.database)).toEqual([]);
    },
  ));

test('a result with unknown inputs stays private', () =>
  withSavedReports(
    async f => {
      await closeInOlderBuild(f);
      await leavePeriodsUnverified(f.db);
      await f.db.execute('DROP TRIGGER summary_parent_revision_changed');
      await f.db.execute(
        "UPDATE symptom_summary_runs SET result_json = json_remove(result_json, '$.inputLineage')",
      );
    },
    async opened => {
      expect(await opened.records('health-summary')).toBe(
        'listed as unavailable',
      );
      expect(await receipts(opened.database)).toEqual([]);
    },
  ));
