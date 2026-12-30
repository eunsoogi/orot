import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import type { createSecureOverviewReader } from '../../../storage/secureOverviewReader';
import {
  createRecordRepository,
  type SqlDatabase,
  type SqlValue,
} from '@orot/storage';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { ensureHealthContextGeneration } from '../../../healthEvidence/healthContext/generation';
import { projectOverviewMetricSnapshot } from '../metricLoader';
import {
  loadOverviewMetricSelection,
  saveOverviewMetricSelection,
} from '../metricSelection';

const { DatabaseSync } = require('node:sqlite');
export const now = new Date('2026-01-15T12:00:00Z');
export const gate = () => {
  let release!: () => void;
  const reached = new Promise<void>(resolve => {
    release = resolve;
  });
  return { reached, release };
};

type ReadDisplaySteps = ReturnType<
  typeof createSecureOverviewReader
>['readDisplaySteps'];

/** Hold only the deferred protected read so chart readiness can be checked independently. */
export function deferOverviewDisplaySteps(read: ReadDisplaySteps) {
  const releaseSteps = gate();
  const deferredRead: ReadDisplaySteps = async (...args) => {
    await releaseSteps.reached;
    return read(...args);
  };
  const readDisplaySteps = jest.fn(deferredRead);
  return { releaseSteps, readDisplaySteps };
}

export function readonlyOpen(
  filename: string,
  onClose: () => void,
  versionSampled?: () => Promise<void>,
) {
  const db = new DatabaseSync(filename, { readOnly: true });
  const execute: SqlDatabase['execute'] = async (
    sql,
    bindings: SqlValue[] = [],
  ) => {
    const rows = db.prepare(sql).all(...bindings);
    if (sql === 'PRAGMA data_version') await versionSampled?.();
    return { rows };
  };
  return {
    execute,
    async transaction(
      work: Parameters<SqlDatabase['transaction']>[0],
    ): Promise<void> {
      db.exec('BEGIN TRANSACTION');
      let active = true;
      const commit = () => {
        db.exec('COMMIT');
        active = false;
        return { rows: [] };
      };
      const rollback = () => {
        db.exec('ROLLBACK');
        active = false;
        return { rows: [] };
      };
      try {
        await work({ execute, commit, rollback });
        if (active) commit();
      } catch (error) {
        if (active) rollback();
        throw error;
      }
    },
    close() {
      db.close();
      onClose();
    },
  };
}

/** Opens one file as the native reader does and counts the connections and the
 * transactions read through them. */
export function countedReadonlyOpen(filename: string) {
  const count = { opened: 0, closed: 0, reads: 0 };
  const open = () => {
    count.opened++;
    const connection = readonlyOpen(filename, () => {
      count.closed++;
    });
    return {
      ...connection,
      transaction(work: Parameters<SqlDatabase['transaction']>[0]) {
        count.reads++;
        return connection.transaction(work);
      },
      closeOwnedPhysical: async () => connection.close(),
    };
  };
  return { count, open };
}

export async function seed(db: SqlDatabase) {
  await prepareBorrowedDatabase(db);
  await db.transaction(ensureHealthContextGeneration);
  const records = createRecordRepository(db);
  await saveOverviewMetricSelection(records, ['sleep', 'heartRate']);
  await records.put(
    'health_observation',
    healthObservation('sample', 'heart_rate', '2026-01-14T12:00:00Z'),
  );
  return records;
}

/** Seed comparable chart data in both seven-day periods. */
export async function seedOverviewChartSamples(
  repo: Awaited<ReturnType<typeof seed>>,
) {
  for (const delta of [1, 8]) {
    const date = new Date(Date.now() - delta * 86_400_000).toISOString();
    for (const [concept, amount, unit] of [
      ['step_count', 6200 - delta * 100, 'count'],
      ['body_mass', 70 + delta / 10, 'kg'],
    ] as const) {
      const row = healthObservation(concept + delta, concept, date);
      await repo.put('health_observation', {
        ...row,
        ingestedAt: new Date().toISOString(),
        value: { kind: 'quantity', amount, unit },
      });
    }
    await repo.put('health_observation', {
      ...healthObservation(
        'sleep-' + delta,
        'HKCategoryTypeIdentifierSleepAnalysis',
        date,
        'healthkit',
        'imported',
        new Date(Date.parse(date) + 28_800_000).toISOString(),
      ),
      ingestedAt: new Date().toISOString(),
    });
  }
}

export async function project(
  tx: Parameters<typeof projectOverviewMetricSnapshot>[0],
) {
  const preference = createRecordRepository({
    execute: tx.execute,
    async transaction() {
      throw new Error('Unexpected preference write.');
    },
  });
  return {
    chart: await projectOverviewMetricSnapshot(tx, now),
    selection: await loadOverviewMetricSelection(preference),
  };
}

export { captureColdOverviewHostTrace as captureColdChartTrace } from '../../../../test-support/coldOverviewHostTrace';
