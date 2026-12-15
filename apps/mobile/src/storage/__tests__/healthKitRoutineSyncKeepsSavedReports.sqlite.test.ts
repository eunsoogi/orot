import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository, localQueryTimestampKey } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { commonObservationRecordId } from '../../healthkit/commonObservations/mapper';
import { syncCommonObservationChanges } from '../../healthkit/commonObservations/sync';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import {
  healthKit,
  page,
} from '../../healthkit/commonObservations/testSupport/sync';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { setupConversationArtifactSchema } from '../conversationArtifactSchema';
import { setupConversationPeriodGuards } from '../conversationPeriodGuards';

// #3142 / #3150: a saved report was valid when it was saved. Routine
// HealthKit syncs, their statistics enrichment and edits of rows that only
// fall inside a saved period keep all four kinds of saved rows. Deleting a
// directly cited source still removes the report. Synthetic values only.
const feature = 'restingHeartRate' as const;
const clock = () => new Date(2035, 0, 15, 20).toISOString();
const summary = { count: 4, minimum: 50, maximum: 81, mean: 61.25 };
const sample = (id: string, withSummary: boolean, day = 14) =>
  healthKitSample(feature, {
    id,
    value: summary.mean,
    startDate: new Date(2035, 0, day, 10).toISOString(),
    endDate: new Date(2035, 0, day, 11).toISOString(),
    ...(withSummary ? { heartRateSampleSummary: summary } : {}),
  });
const rowId = (id: string) => commonObservationRecordId(feature, id);

async function fixture() {
  const source = openSqliteTestDatabase(':memory:');
  const db = guardedNativeDatabase(source.database);
  await prepareBorrowedDatabase(db);
  await completeCanonicalLocalStorageSetup(
    db,
    createRecordRepository(db),
    () => true,
  );
  const repository = createRecordRepository(db);
  await syncCommonObservationChanges({
    feature,
    repository,
    healthKit: healthKit([
      page({
        addedSamples: [sample('known', false), sample('cited', false, 13)],
        cursor: 'a1',
      }),
    ]),
    now: clock,
  });
  const from = localQueryTimestampKey(new Date(2035, 0, 8).toISOString());
  const to = localQueryTimestampKey(new Date(2035, 0, 16).toISOString());
  const run = (sql: string, args: (string | null)[] = []) =>
    db.execute(sql, args);
  for (const id of ['saved-report', 'cited-report']) {
    await run(
      'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
      [id, 'session', clock(), '{}'],
    );
    await run(
      'INSERT INTO conversation_artifact_periods (artifact_id, topic, from_key, to_key, data_available_through_key) VALUES (?, ?, ?, ?, ?)',
      [id, 'measurements', from, to, localQueryTimestampKey(clock())],
    );
  }
  await run(
    "INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES ('cited-report', 'health_observation', ?)",
    [rowId('cited')],
  );
  await run(
    "INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES ('summary-run', ?, 'synthetic', ?)",
    [clock(), JSON.stringify({ inputLineage: 'complete' })],
  );
  await run(
    "INSERT INTO symptom_summary_periods (summary_id, topic, from_key, to_key) VALUES ('summary-run', 'measurements', ?, ?)",
    [from, to],
  );
  await run(
    "INSERT INTO visit_questions (id, effective_at, recorded_at, ingested_at, payload_json) VALUES ('visit-question', ?, ?, ?, '{}')",
    [clock(), clock(), clock()],
  );
  await run(
    "INSERT INTO visit_question_periods (question_id, topic, from_key, to_key, dependency_id) VALUES ('visit-question', 'measurements', ?, ?, 'synthetic-dependency')",
    [from, to],
  );
  const count = async (table: string, id: string) =>
    Number(
      (
        await db.execute(`SELECT COUNT(*) AS n FROM ${table} WHERE id = ?`, [
          id,
        ])
      ).rows[0]?.n,
    );
  const saved = async () => ({
    report: await count('conversation_artifacts', 'saved-report'),
    cited: await count('conversation_artifacts', 'cited-report'),
    summary: await count('symptom_summary_runs', 'summary-run'),
    visit: await count('visit_questions', 'visit-question'),
  });
  const all = { report: 1, cited: 1, summary: 1, visit: 1 };
  expect(await saved()).toEqual(all);
  return { source, db, repository, saved, all };
}

const enrich = () =>
  jest.fn(async () => ({
    availability: 'available' as const,
    status: 'completed' as const,
    readAuthorization: 'notObservable' as const,
    samples: [sample('known', true)],
  }));

test.each([
  'statistics enrichment',
  'newly synced sample',
  'value edit',
  'HealthKit deletion of an uncited row',
] as const)('a %s inside saved periods keeps every saved row', async event => {
  const f = await fixture();
  try {
    if (event === 'statistics enrichment') {
      const refreshDerivedSamples = enrich();
      await syncCommonObservationChanges({
        feature,
        repository: f.repository,
        healthKit: healthKit([page({ addedSamples: [], cursor: 'a2' })]),
        now: clock,
        refreshDerivedSamples,
      });
      expect(refreshDerivedSamples).toHaveBeenCalled();
      expect(
        await f.repository.get('health_observation', rowId('known')),
      ).toMatchObject({ heartRateSampleSummary: summary });
    } else if (event === 'newly synced sample') {
      await syncCommonObservationChanges({
        feature,
        repository: f.repository,
        healthKit: healthKit([
          page({
            addedSamples: [
              sample('late', false, 12),
              sample('later', false, 12),
            ],
            cursor: 'a2',
          }),
        ]),
        now: () => new Date(2035, 0, 15, 21).toISOString(),
      });
    } else if (event === 'value edit') {
      const row = await f.repository.get('health_observation', rowId('known'));
      const value = row?.value;
      if (!row || value?.kind !== 'quantity') throw new Error('Missing row');
      const edited = { ...row, value: { ...value, amount: value.amount + 1 } };
      await commitHealthKitChanges(f.repository, async writer => {
        await writer.put('health_observation', edited);
        return 0;
      });
    } else {
      await commitHealthKitChanges(f.repository, async writer =>
        Number(await writer.delete('health_observation', rowId('known'))),
      );
      expect(
        await f.repository.get('health_observation', rowId('known')),
      ).toBeNull();
    }
    expect(await f.saved()).toEqual(f.all);
  } finally {
    f.source.close();
  }
});

test('deleting a directly cited source still removes its report', async () => {
  const f = await fixture();
  try {
    await commitHealthKitChanges(f.repository, async writer =>
      Number(await writer.delete('health_observation', rowId('cited'))),
    );
    expect(await f.saved()).toEqual({ ...f.all, cited: 0 });
  } finally {
    f.source.close();
  }
});

test('reopening a database from an earlier build drops its period triggers once', async () => {
  const f = await fixture();
  try {
    const names = async () =>
      (
        await f.db.execute(
          "SELECT name FROM sqlite_master WHERE type = 'trigger' AND (name GLOB 'conversation_period_*' OR name GLOB 'summary_period_deleted_*' OR name GLOB 'visit_question_period_moved_*')",
        )
      ).rows.map(row => row.name);
    expect(await names()).toEqual([]);
    // A trigger left by an earlier build.
    await f.db.execute(
      "CREATE TRIGGER conversation_period_changed_health_observations AFTER UPDATE ON health_observations BEGIN DELETE FROM conversation_artifacts WHERE id = 'saved-report'; END",
    );
    await f.db.transaction(setupConversationArtifactSchema);
    expect(await names()).toEqual([]);
    const cookie = async () =>
      (await f.db.execute('PRAGMA schema_version')).rows[0]?.schema_version;
    const before = await cookie();
    await f.db.transaction(setupConversationPeriodGuards);
    expect(await cookie()).toBe(before);
  } finally {
    f.source.close();
  }
});
