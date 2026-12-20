// The At a Glance Walking comparison must survive ordinary iPhone and Apple
// Watch step data while still never counting one walk twice. All records are
// synthetic and stored in a real file-backed SQLite database.
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { projectOverviewDisplaySteps } from './overviewDisplaySteps';
import { readOverviewScopedQuantityChartHealthContext } from './readOverviewScopedQuantityChartHealthContext';
import { makeOverviewStepReadPlan } from './overviewStepReadPlan';
import { projectOverviewMetricSnapshot } from './metricLoader';

// The mobile project has no Node type definitions; type only what is used.
const { mkdtempSync, rmSync } = require('node:fs') as {
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
};
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as { join(...parts: string[]): string };

type Packet = {
  device: 'phone' | 'watch';
  start: number;
  end: number;
  count: number;
};

const devices = {
  phone: {
    sourceName: 'Synthetic Phone',
    sourceIdentifier: 'synthetic-phone',
    productType: 'iPhone0,0',
  },
  watch: {
    sourceName: 'Synthetic Watch',
    sourceIdentifier: 'synthetic-watch',
    productType: 'Watch0,0',
  },
};

/** Day 0 is the (partial) current day; days 1 to 14 form the two windows. */
async function projectSteps(packets: (day: number) => Packet[]) {
  const directory = mkdtempSync(join(tmpdir(), 'overview-step-sources-'));
  const { database, close } = openSqliteTestDatabase(
    join(directory, 'overview.sqlite'),
  );
  const time = (day: number, hour: number) =>
    new Date(2035, 0, 13 - day, hour).toISOString();
  try {
    await prepareBorrowedDatabase(database);
    await ensureHealthContextGeneration(database);
    const repository = createRecordRepository(database);
    for (let day = 0; day <= 14; day++) {
      for (const [index, packet] of packets(day).entries()) {
        const id = `${packet.device}-${day}-${index}`;
        await repository.put('health_observation', {
          id,
          effectiveAt: time(day, packet.start),
          endedAt: time(day, packet.end),
          recordedAt: time(day, packet.end),
          ingestedAt: time(day, packet.end),
          observationKind: 'measurement',
          concept: 'step_count',
          value: { kind: 'quantity', amount: packet.count, unit: 'count' },
          reviewState: { status: 'unreviewed' },
          provenance: {
            origin: 'imported',
            sourceRecordIds: [id],
            source: { system: 'healthkit', ...devices[packet.device] },
          },
        });
      }
    }
    const { deferredSteps } = await projectOverviewMetricSnapshot(
      database,
      new Date(time(0, 23)),
      ['steps'],
      undefined,
      'overview-display',
    );
    expect(deferredSteps).toBeDefined();
    const selected = await projectOverviewDisplaySteps(
      database,
      deferredSteps!,
    );
    const isolated = await readOverviewScopedQuantityChartHealthContext(
      database,
      deferredSteps!.window,
      'overview-steps',
    );
    expect(makeOverviewStepReadPlan(isolated)).toEqual(deferredSteps);
    expect(
      await projectOverviewDisplaySteps(
        database,
        makeOverviewStepReadPlan(isolated),
      ),
    ).toEqual(selected);
    if (!selected || selected === 'partial-empty')
      throw new Error('Expected a step projection');
    return selected;
  } finally {
    close();
    rmSync(directory, { recursive: true, force: true });
  }
}

const mean = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
const watchCount = (day: number) => 3000 + day * 10;
const recentWatch = mean([1, 2, 3, 4, 5, 6, 7].map(watchCount));
const previousWatch = mean([8, 9, 10, 11, 12, 13, 14].map(watchCount));

describe('Walking comparison with iPhone and Apple Watch steps', () => {
  test('keeps the single-source comparison', async () => {
    const { comparison } = await projectSteps(day => [
      { device: 'watch', start: 9, end: 10, count: watchCount(day) },
    ]);
    expect(comparison).toMatchObject({
      recent: recentWatch,
      previous: previousWatch,
      recentCoverage: 7,
      previousCoverage: 7,
    });
  });

  test('adds disjoint phone and watch packets', async () => {
    const { comparison } = await projectSteps(day => [
      { device: 'phone', start: 8, end: 9, count: 1000 },
      { device: 'watch', start: 15, end: 16, count: watchCount(day) },
    ]);
    expect(comparison).toMatchObject({
      recent: recentWatch + 1000,
      previous: previousWatch + 1000,
      recentCoverage: 7,
      previousCoverage: 7,
    });
  });

  test('counts a walk recorded by both devices once', async () => {
    const { comparison, days } = await projectSteps(day => [
      { device: 'phone', start: 9, end: 10, count: 2900 },
      { device: 'watch', start: 9, end: 10, count: watchCount(day) },
    ]);
    expect(comparison).not.toBeNull();
    // One source is preferred for the shared interval, so the daily total
    // is either device's count and never the 2900 + watch sum.
    expect([2900, recentWatch]).toContain(comparison!.recent);
    expect([2900, previousWatch]).toContain(comparison!.previous);
    expect(comparison).toMatchObject({
      recentCoverage: 7,
      previousCoverage: 7,
    });
    // Deduplicated days remain visibly partial on the chart.
    expect(days.filter(day => day.date !== days.at(-1)!.date)).toEqual(
      expect.arrayContaining([expect.objectContaining({ partial: true })]),
    );
  });

  test('uses the deduplicated total for one overlapping day', async () => {
    const { comparison } = await projectSteps(day => [
      { device: 'watch', start: 9, end: 10, count: watchCount(day) },
      ...(day === 10
        ? [{ device: 'phone' as const, start: 9, end: 10, count: 50 }]
        : []),
    ]);
    expect(comparison).not.toBeNull();
    expect(comparison!.recent).toBe(recentWatch);
    const otherPrevious = [8, 9, 11, 12, 13, 14].map(watchCount);
    expect([previousWatch, mean([...otherPrevious, 50])]).toContain(
      comparison!.previous,
    );
    expect(comparison!.previous).not.toBe(
      mean([...otherPrevious, watchCount(10) + 50]),
    );
    expect(comparison!.previousCoverage).toBe(7);
  });

  test('withholds only days whose packets cross midnight', async () => {
    const { comparison } = await projectSteps(day => [
      { device: 'watch', start: 9, end: 10, count: watchCount(day) },
      ...(day === 3
        ? [{ device: 'phone' as const, start: 23, end: 25, count: 400 }]
        : []),
    ]);
    expect(comparison).not.toBeNull();
    expect(comparison!.previousCoverage).toBe(7);
    expect(comparison!.recentCoverage).toBeLessThan(7);
  });

  test('has no comparison when no recent day can be assigned', async () => {
    const { comparison } = await projectSteps(day =>
      day >= 1 && day <= 7
        ? [{ device: 'phone', start: 23, end: 25, count: 400 }]
        : [{ device: 'watch', start: 9, end: 10, count: watchCount(day) }],
    );
    expect(comparison).toBeNull();
  });
});
