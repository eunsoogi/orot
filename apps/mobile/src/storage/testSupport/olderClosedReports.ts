import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { listRecentMaterial } from '../../generatedReports/catalog';
import {
  leavePeriodsUnverified,
  restoreOlderReportFormat,
} from './olderReportFormat';
import type { withSavedReports } from './savedReportsOverOneRecord';

type Fixture = Parameters<Parameters<typeof withSavedReports>[0]>[0];
type Reopened = Parameters<Parameters<typeof withSavedReports>[1]>[0];

export const text = '심박수 128 count/min 기록이 있어요.';
export const standalone = ['health-summary', 'standalone-possibility'];
export const bodies = async (db: Fixture['db']) =>
  (await db.execute('SELECT * FROM symptom_summary_runs ORDER BY id')).rows;
export const receipts = async (db: Fixture['db']) =>
  (
    await db.execute(
      "SELECT report_id FROM saved_report_source_edits WHERE report_kind = 'generated_summary' ORDER BY report_id",
    )
  ).rows.map(row => row.report_id);
// Not a corrected number, which the older builds already kept readable.
export const edit = (f: Fixture) =>
  f.repository.put('health_observation', {
    ...f.inside,
    provenance: { ...f.inside.provenance, origin: 'derived' },
  });
const addInPeriod = (f: Fixture) =>
  f.repository.put('health_observation', {
    ...f.inside,
    id: 'later-record',
    effectiveAt: '2026-10-02T01:00:00Z',
  });

/** Close the reports as an earlier build did, and prove that only the marker
 * says so while every saved row stays. */
export async function closeInOlderBuild(
  f: Fixture,
  change: (f: Fixture) => Promise<unknown> = edit,
  addedInPeriod = false,
) {
  await f.save('card', {
    providerId: 'synthetic',
    modelId: 'synthetic',
    healthSummary: { summaryId: 'health-summary', window },
  });
  const before = await bodies(f.db);
  await restoreOlderReportFormat(f.db, addedInPeriod);
  await change(f);
  const { rows } = await f.db.execute(
    'SELECT id FROM conversation_invalid_summaries ORDER BY id',
  );
  expect(rows.map(row => row.id)).toEqual(standalone);
  expect(await bodies(f.db)).toEqual(before);
}
/** An older database whose periods cannot be verified, with no marker. */
async function quarantineOnOpening(f: Fixture) {
  await f.save('card', {
    providerId: 'synthetic',
    modelId: 'synthetic',
    healthSummary: { summaryId: 'health-summary', window },
  });
  await restoreOlderReportFormat(f.db);
  await leavePeriodsUnverified(f.db);
}
export const closures: [string, (f: Fixture) => Promise<unknown>][] = [
  ['an edited source', f => closeInOlderBuild(f)],
  ['a row added in its period', f => closeInOlderBuild(f, addInPeriod, true)],
  [
    'a source that went later without closing it again',
    f =>
      closeInOlderBuild(
        f,
        async () => {
          // Only the period still names the record.
          await f.db.execute(
            "DELETE FROM symptom_summary_sources WHERE record_kind = 'health_observation'",
          );
          await addInPeriod(f);
          await f.repository.delete('health_observation', f.inside.id);
        },
        true,
      ),
  ],
  [
    'a source that no deletion rule saw go',
    f =>
      closeInOlderBuild(f, async () => {
        await edit(f);
        await f.db.execute(
          'DROP TRIGGER summary_source_deleted_health_observation',
        );
        await f.db.execute(
          "DELETE FROM health_observations WHERE id = 'inside'",
        );
      }),
  ],
  ['an unverified period', quarantineOnOpening],
  [
    'an edited source and an unverified period',
    async f => {
      await closeInOlderBuild(f);
      await leavePeriodsUnverified(f.db);
    },
  ],
];

/** The saved text in Records, At a Glance and the restored Conversation. */
export async function expectOpen(opened: Reopened) {
  // The app installs both catalogs together before any list opens.
  await opened.summaries.prepareRetentionGuards();
  expect(await opened.records('health-summary')).toContain(text);
  expect(await opened.records('standalone-possibility')).toContain(
    'Saved possibility text',
  );
  const recent = await listRecentMaterial(opened.database);
  expect(recent.map(row => row.id)).toEqual(expect.arrayContaining(standalone));
  expect(JSON.stringify(await opened.conversation('card'))).toContain(text);
  expect(opened.unopened).not.toHaveBeenCalled();
}
