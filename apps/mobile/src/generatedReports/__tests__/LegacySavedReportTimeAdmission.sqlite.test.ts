import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/deviceKeychain';
import { pairRows } from '../../../test-support/pairRows';
import type { SqlDatabase } from '@orot/storage';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import { readDailyReportSourceCandidate } from '../../storage/dailyReportArtifactValidation';
import { dailyReportRecoveryFixture } from '../../storage/testSupport/dailyReportRecoveryFixture';
import { withSavedReports } from '../../storage/testSupport/savedReportsOverOneRecord';
import { text as healthText } from '../../storage/testSupport/olderClosedReports';
import {
  readReportAvailability,
  savedBodies,
} from '../../storage/testSupport/savedReportAvailabilityFixture';

const states = [
  'exact',
  'missing',
  'null',
  'contradictory',
  'missing-marked',
  'exact-marked',
  'missing-quarantined',
] as const;
type State = (typeof states)[number];

/** The input represents the original bytes of an older-format synthetic row.
 * No post-save body rewrite, invented time, or synthetic display receipt. */
function legacyBody<T extends Record<string, unknown>>(
  body: T,
  field: string,
  state: State,
) {
  const value: Record<string, unknown> = { ...body };
  if (state.startsWith('missing')) delete value[field];
  else if (state === 'null') value[field] = null;
  else if (state === 'contradictory') value[field] = '2034-12-31T12:00:00Z';
  return value;
}

async function applyState(database: SqlDatabase, id: string, state: State) {
  if (state.endsWith('marked')) {
    await database.execute(
      'INSERT OR IGNORE INTO conversation_invalid_summaries VALUES (?)',
      [id],
    );
    // A missing witness is itself the reported historical state.
    await database.execute(
      'DELETE FROM saved_report_source_edits WHERE report_id=?',
      [id],
    );
    await database.execute(
      'DELETE FROM daily_report_historical_bodies WHERE run_id=?',
      [id],
    );
    await database.execute(
      'DELETE FROM standalone_summary_body_receipts WHERE summary_id=?',
      [id],
    );
  }
  if (state === 'missing-quarantined')
    await database.execute(
      "INSERT OR REPLACE INTO summary_period_policy (summary_id,status) VALUES (?, 'quarantined')",
      [id],
    );
}

async function evidence(database: SqlDatabase, id: string) {
  const { rows } = await database.execute(
    `SELECT r.created_at,r.result_json,
      EXISTS(SELECT 1 FROM conversation_invalid_summaries i WHERE i.id=r.id) AS marked,
      EXISTS(SELECT 1 FROM saved_report_source_edits e WHERE e.report_id=r.id AND e.report_kind='generated_summary') AS receipt,
      (SELECT status FROM summary_period_policy p WHERE p.summary_id=r.id) AS period
      FROM symptom_summary_runs r WHERE r.id=?`,
    [id],
  );
  expect(rows).toHaveLength(1);
  return rows[0]!;
}

function expectReportAvailability(
  actual: Awaited<ReturnType<typeof readReportAvailability>>,
  open: boolean,
  recent: boolean,
) {
  expect(actual).toEqual({
    recordsReadable: open,
    detailOriginal: open,
    detailRewrite: false,
    detailClosed: !open,
    parentOriginal: open,
    parentRewrite: false,
    parentClosed: !open,
    recentStock: recent,
    recentIndexed: recent,
    deletable: true,
  });
}

describe.each(['current', 'older'] as const)('legacy Daily %s', version => {
  test.each(states)('original persisted timestamp %s', state =>
    withReopenableDatabase(async f => {
      const { candidate } = await dailyReportRecoveryFixture(f.database);
      const { report } = candidate.result;
      const id = 'legacy-original-daily';
      const original = {
        inputLineage: 'complete',
        context: candidate.context,
        report: legacyBody(report, 'generatedAt', state),
        lineage: candidate.lineage,
      };
      // Seed the original raw legacy shape; the current writer would reject
      // absent/invalid generatedAt and must not be claimed as that writer.
      await f.database.transaction(async tx => {
        await tx.execute('INSERT INTO symptom_summary_runs VALUES (?,?,?,?)', [
          id,
          report.generatedAt,
          candidate.context.provider.modelId,
          JSON.stringify(original),
        ]);
        await tx.execute(
          'INSERT INTO daily_report_revisions (identity_key,revision,run_id) VALUES (?,1,?)',
          [candidate.context.identity.key, id],
        );
        await tx.execute(
          'INSERT INTO daily_report_heads (identity_key,active_run_id,revision,deleted) VALUES (?,?,1,0)',
          [candidate.context.identity.key, id],
        );
        await tx.execute(
          "INSERT OR REPLACE INTO summary_period_policy (summary_id,status) VALUES (?, 'current')",
          [id],
        );
      });
      if (version === 'older') {
        // Real retained supersession, not a fixture-created display receipt.
        const daily = createDailyReportStorage(f.database);
        expect(
          await daily.save({
            ...candidate,
            runId: 'legacy-synthetic-successor',
            mode: { kind: 'revise', expectedRunId: id },
            result: {
              ...candidate.result,
              report: {
                ...report,
                generatedAt: '2035-01-01T12:03:00Z',
                observations: report.observations.map(c => ({
                  ...c,
                  text: 'Distinct successor',
                })),
              },
            },
          }),
        ).toEqual({ status: 'saved' });
      }
      await applyState(f.database, id, state);
      const before = await savedBodies(f.database);
      const proof = await evidence(f.database, id);
      f.reopen();
      const actual = await readReportAvailability(
        f.database,
        id,
        'Synthetic report',
      );
      const lookup = await createDailyReportStorage(f.database).lookup(
        candidate.context.identity,
        undefined,
        'overview-presentation',
      );
      const open = state === 'exact' || state === 'missing' || state === 'null';
      expectReportAvailability(actual, open, open && version === 'current');
      expect(lookup.status).toBe(
        version === 'older' || open ? 'saved' : 'stale',
      );
      expect(JSON.stringify(lookup).includes('Synthetic report')).toBe(
        version === 'current' && open,
      );
      expect(JSON.stringify(lookup).includes('Distinct successor')).toBe(
        version === 'older',
      );
      let exactSource = false;
      await f.database.transaction(async tx => {
        exactSource = (await readDailyReportSourceCandidate(tx, id)) !== null;
      });
      expect(exactSource).toBe(version === 'current' && state === 'exact');
      expect(await savedBodies(f.database)).toEqual(before);
      expect(await evidence(f.database, id)).toEqual(proof);
    }),
  );
});

const families = [
  ['health-summary', healthText],
  ['standalone-possibility', 'Saved possibility text'],
] as const;
describe.each(families)('legacy %s', (source, originalText) => {
  const own = pairRows(families, states).filter(([[id]]) => id === source);
  // Each family opens a report whose time is exact and refuses it once marked.
  const rows = new Set<State>([
    'exact',
    'exact-marked',
    ...own.map(([, state]) => state),
  ]);
  test.each([...rows])('original persisted timestamp %s', state => {
    const id = 'legacy-original-' + source;
    let before: Awaited<ReturnType<typeof savedBodies>>;
    let proof: Awaited<ReturnType<typeof evidence>>;
    return withSavedReports(
      async f => {
        const raw = (
          await f.db.execute(
            'SELECT created_at,model_name,result_json FROM symptom_summary_runs WHERE id=?',
            [source],
          )
        ).rows[0]!;
        const original = legacyBody(
          { ...JSON.parse(String(raw.result_json)), id },
          'createdAt',
          state,
        );
        await f.db.execute(
          'INSERT INTO symptom_summary_runs VALUES (?,?,?,?)',
          [id, raw.created_at!, raw.model_name!, JSON.stringify(original)],
        );
        await f.db.execute(
          "INSERT OR REPLACE INTO summary_period_policy (summary_id,status) VALUES (?, 'current')",
          [id],
        );
        await applyState(f.db, id, state);
        before = await savedBodies(f.db);
        proof = await evidence(f.db, id);
      },
      async opened => {
        const actual = await readReportAvailability(
          opened.database,
          id,
          originalText,
        );
        const open = state === 'exact';
        expectReportAvailability(actual, open, open);
        expect(await savedBodies(opened.database)).toEqual(before);
        expect(await evidence(opened.database, id)).toEqual(proof);
      },
    );
  });
});
