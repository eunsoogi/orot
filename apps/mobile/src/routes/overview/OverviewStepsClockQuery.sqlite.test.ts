import { createRecordRepository, type SqlExecutor } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { ensureHealthContextCoveringIndexes } from '../../healthEvidence/healthContext/healthContextCoveringIndexes';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { captureOverviewStepsClock } from './overviewStepsClock';
import { readOverviewStepsClockFacet } from './readOverviewStepsClockFacet';

test('Step clock time lookup seeks the existing scoped activity index and returns a scalar receipt', async () =>
  withMigratedDatabase(async ({ database }) => {
    await ensureHealthContextGeneration(database);
    await ensureHealthContextCoveringIndexes(database);
    const repository = createRecordRepository(database);
    const now = new Date('2035-01-14T10:00:00.000Z');
    const start = '2035-01-14T10:05:00.000123Z';
    const end = '2035-01-14T10:07:00.000123Z';
    await repository.put('health_observation', {
      id: 'scope-synthetic-steps',
      effectiveAt: start,
      endedAt: end,
      recordedAt: end,
      ingestedAt: end,
      observationKind: 'measurement',
      concept: 'step_count',
      value: { kind: 'quantity', amount: 20, unit: 'count' },
      reviewState: { status: 'unreviewed' },
      provenance: {
        origin: 'imported',
        sourceRecordIds: ['scope-synthetic-steps'],
      },
    });
    const scoped: SqlExecutor = {
      async execute(sql, parameters) {
        const plan = await database.execute(
          'EXPLAIN QUERY PLAN ' + sql,
          parameters,
        );
        const details = plan.rows.map(row => String(row.detail));
        expect(
          details.some(row =>
            /SEARCH r USING INDEX health_context_activity_covering.*<expr>>\?.*<expr><\?/u.test(
              row,
            ),
          ),
        ).toBe(true);
        return database.execute(sql, parameters);
      },
    };
    expect(await captureOverviewStepsClock(scoped, now, 'UTC')).toBe(
      Date.parse(start) + 1,
    );
    expect(
      await captureOverviewStepsClock(
        scoped,
        new Date(Date.parse(start) + 1),
        'UTC',
      ),
    ).toBe(Date.parse(end) + 1);
  }));

test('revoked or mismatched selected Steps owners never reach ranking/packet lookup', async () =>
  withMigratedDatabase(async ({ database }) => {
    const sql = jest.fn(database.execute.bind(database));
    const tx = { execute: sql };
    const now = new Date('2035-01-14T10:00:00Z');
    await expect(
      readOverviewStepsClockFacet(tx, now, 'wrong-scope', () => false),
    ).resolves.toBeUndefined();
    expect(sql).not.toHaveBeenCalled();
    await expect(
      readOverviewStepsClockFacet(tx, now, 'wrong-scope', () => true),
    ).resolves.toBeUndefined();
    expect(sql).toHaveBeenCalledTimes(1);
    expect(sql.mock.calls[0]![0]).toContain('healthkit_sync_checkpoints');
  }));
