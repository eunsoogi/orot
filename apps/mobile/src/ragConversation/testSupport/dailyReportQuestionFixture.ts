import { retainedRecords } from '../../aiFeatures/integration/retainedMaterial';
import { createDailyReportIdentity } from '@orot/domain';
import type { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';

/** A saved daily report that cites the stored record `inside`. Only its lookup is synthetic. */
export async function dailyReportQuestionFixture(
  f: Awaited<ReturnType<typeof healthContextFixture>>,
  readsFail: () => boolean,
) {
  const runId = 'synthetic-report';
  const cited = async () =>
    JSON.stringify(await f.repository.get('health_observation', 'inside'));
  const reported = await cited();
  await f.database.execute(
    "INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES (?, '2035-01-01T00:00:00Z', 'synthetic', '{}')",
    [runId],
  );
  let replaced = false;
  const isCurrent = async () => {
    if (readsFail()) throw new Error('Synthetic storage read failure.');
    return !replaced && (await cited()) === reported;
  };
  const source = f.registry.addReference({
    reference: {
      sourceKind: 'personal_record',
      sourceId: 'inside',
      sourceRevision: '1',
      evidenceId: 'inside',
      evidenceRevision: '1',
      effectiveTime: null,
      locator: {},
      reviewState: 'unreviewed',
    },
    retained: retainedRecords([
      { kind: 'health_observation', record: f.inside },
    ]),
    validate: isCurrent,
    readSource: async () => ({
      status: 'available',
      document: {
        sourceKind: 'personal_record',
        records: [{ kind: 'health_observation', record: f.inside }],
      },
    }),
  });
  return {
    entry: {
      intent: 'conversation',
      entryKey: 'synthetic-entry',
      dailyReport: {
        identity: createDailyReportIdentity('2035-01-01', 'UTC'),
        runId,
        revision: 1,
      },
    } as const,
    resolve: async () => {
      if (readsFail()) return { status: 'unavailable' as const };
      return (await isCurrent())
        ? { status: 'current' as const, sources: [source] }
        : { status: 'stale' as const };
    },
    replace: async () => {
      replaced = true;
      await f.database.execute(
        'INSERT INTO conversation_invalid_summaries (id) VALUES (?)',
        [runId],
      );
    },
  };
}
