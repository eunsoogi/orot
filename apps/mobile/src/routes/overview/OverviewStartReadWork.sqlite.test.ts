import type { SqlExecutor } from '@orot/storage';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import * as evidence from '../../aiFeatures/integration/evidenceUtils';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import {
  bindOverviewComparisonOwner,
  overviewComparisonSource,
} from './overviewComparisonSource';
import { readStoredOverview } from './selectedOverviewSnapshot';
import { saveOverviewWidgetSelection } from './metricSelection';
import { overviewAsleepIntervalCondition } from './overviewAsleepInterval';
import { captureDefaultOverviewClock } from './overviewDefaultClockWitness';
import { seedOverviewComparisonMembership } from './testSupport/overviewComparisonMembershipFixture';

/** The stored start read of six measures over fourteen synthetic days. */
async function startRead(
  check: (
    chart: Awaited<ReturnType<typeof readStoredOverview>>['chart'],
    statements: readonly Parameters<SqlExecutor['execute']>[],
    database: SqlExecutor,
  ) => void | Promise<void>,
) {
  await withMigratedDatabase(async ({ database }) => {
    const repository = createRecordRepository(database);
    await completeCanonicalLocalStorageSetup(database, repository, () => true);
    const { now } = await seedOverviewComparisonMembership(database);
    await saveOverviewWidgetSelection(repository, [
      'sleep',
      'heartRate',
      'steps',
      'bodyMass',
      'workouts',
      'bloodPressure',
    ]);
    const statements: Parameters<SqlExecutor['execute']>[] = [];
    const tx: SqlExecutor = {
      execute: (...statement) => {
        statements.push(statement);
        return database.execute(...statement);
      },
    };
    bindOverviewComparisonOwner(tx, () => true);
    const { chart } = await readStoredOverview(tx, now, true);
    expect(chart.metrics.sleep?.comparison?.recentCoverage).toBe(7);
    await check(chart, statements, database);
  });
}

test('the start read decodes no source member before someone asks for the sources', async () => {
  const fingerprint = jest.spyOn(evidence, 'fingerprint');
  await startRead(({ metrics }) => {
    expect(fingerprint).not.toHaveBeenCalled();
    const source = overviewComparisonSource(metrics.sleep!);
    expect(source?.members.length).toBeGreaterThan(0);
    expect(source?.reference).toBe(source?.reference);
    expect(fingerprint).toHaveBeenCalled();
  });
  fingerprint.mockRestore();
});

test('no statement of the start read opens every older observation', async () => {
  await startRead(async (_, statements, database) => {
    const unbounded: string[] = [];
    const measures = statements.filter(([sql]) =>
      sql.includes('health_observations'),
    );
    expect(measures).not.toEqual([]);
    for (const [sql, binds] of measures)
      for (const { detail } of (
        await database.execute(`EXPLAIN QUERY PLAN ${sql}`, binds)
      ).rows)
        // Without a start bound, only the index that holds the interval ends
        // tells the days apart. Any other one opens each older record.
        if (
          /^(SCAN|SEARCH) r /.test(`${detail}`) &&
          !/>\?|\(id=\?|health_context_heart_covering/.test(`${detail}`)
        )
          unbounded.push(`${detail}`);
    expect(unbounded).toEqual([]);
  });
});

test('an older sleep record is ruled out by its index entry, before its row is read', async () => {
  await startRead((_, statements) => {
    // SQLite checks conditions in their written order, and what makes a record
    // sleep is only in its row. A year of nights would be read otherwise.
    const reads = statements
      .flatMap(([sql]) => sql.split('health_context_heart_covering').slice(1))
      .filter(read => read.includes(overviewAsleepIntervalCondition));
    expect(reads).toHaveLength(4);
    for (const read of reads)
      expect(
        read.slice(
          read.indexOf('WHERE'),
          read.indexOf(overviewAsleepIntervalCondition),
        ),
      ).toMatch(/ >=? (\?|w\.start_key)/);
  });
});

test('an unfinished heart reading is looked for only on the drawn days', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const repository = createRecordRepository(database);
    const { now } = await seedOverviewComparisonMembership(database);
    const reading = (await repository.get(
      'health_observation',
      'heart-start-1',
    ))!;
    const validBefore = async () =>
      (await captureDefaultOverviewClock(database, now, ['heartRate']))
        ?.heartValidBefore;
    const startsBefore = (days: number) =>
      repository.put('health_observation', {
        ...reading,
        id: 'unfinished',
        effectiveAt: new Date(now.getTime() - days * 86_400_000).toISOString(),
        endedAt: new Date(now.getTime() + 60_000).toISOString(),
      });
    // It is drawn on no day, so its end changes nothing. Looking for it would
    // read every heart reading ever stored.
    await startsBefore(20);
    expect(await validBefore()).toBe(new Date(now).setHours(24, 0, 0, 0));
    await startsBefore(3);
    expect(await validBefore()).toBe(now.getTime() + 1);
  });
});

test('the daily totals read the rows of the time index only without the wider one', async () => {
  await startRead(async (_, statements, database) => {
    const [sql, binds] = statements.find(([text]) =>
      text.includes('sensor_counts'),
    )!;
    const plan = async () =>
      (await database.execute(`EXPLAIN QUERY PLAN ${sql}`, binds)).rows.map(
        row => `${row.detail}`,
      );
    expect((await plan()).join()).toContain(
      'SEARCH r USING INDEX health_context_observation_covering',
    );
    const { rows } = await database.execute(sql, binds);
    // An earlier or partly restored database can be without it.
    await database.execute('DROP INDEX health_context_observation_covering');
    const narrow = sql.replace(
      ' INDEXED BY health_context_observation_covering',
      '',
    );
    expect((await database.execute(narrow, binds)).rows).toEqual(rows);
  });
});
