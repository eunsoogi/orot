import { open, type DB } from '../../storage/officialDatabaseClient';
import { AppState } from 'react-native';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createSecureOverviewReader } from '../../storage/secureOverviewReader';
import {
  readonlyOpen,
  seed,
} from './testSupport/overviewReadOnlySnapshotFixture';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { saveOverviewMetricSelection } from './metricSelection';
import { overviewComparisonSource } from './overviewComparisonSource';

jest.mock('../../storage/officialDatabaseClient', () =>
  require('../../../test-support/opSqliteMock').opSqliteMock('synthetic-only'),
);

test('the actual native-owner reader opens only the original admitted source and rechecks the exact protection generation', async () => {
  const file = openOpSqliteFileQueue();
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const generation = (value: number) =>
    '00000000-0000-4000-8000-' + String(value).padStart(12, '0');
  let epoch: string | null = generation(1);
  const confirm = jest.fn(async () => epoch);
  const native = installOverviewNativeSceneFixture({
    encounterProtectedDataGeneration: confirm,
  });
  try {
    const repo = await seed(file.database);
    await saveOverviewMetricSelection(repo, ['sleep', 'bodyMass']);
    const now = new Date(2035, 0, 15, 12);
    const originals = [];
    for (let day = 1; day <= 14; day++) {
      const id = 'body-source-' + day;
      const observation = {
        ...healthObservation(
          id,
          'body_mass',
          new Date(2035, 0, 15 - day, 7).toISOString(),
        ),
        ingestedAt: now.toISOString(),
        value: {
          kind: 'quantity' as const,
          amount: day <= 7 ? 65 : 60,
          unit: 'kg',
        },
        // This local record is valid but should never be gated by the model's 16KiB operand policy.
        ...(day === 1 && {
          reviewState: {
            status: 'needs_review' as const,
            reason: 'synthetic review '.repeat(1100),
          },
        }),
      };
      await repo.put('health_observation', observation);
      originals.push(id);
    }
    let owner: DB | null = guardedNativeDatabase(
      file.database,
    ) as unknown as DB;
    let missedLock = false;
    let retired = false;
    jest.mocked(open).mockClear();
    jest.mocked(open).mockImplementation(() => {
      const reader = readonlyOpen(file.filename, () => {});
      return {
        ...reader,
        async closeOwnedPhysical() {
          await reader.close();
          if (missedLock) epoch = generation(2);
          if (retired) owner = null;
        },
      } as unknown as DB;
    });
    const read = createSecureOverviewReader(
      async () => {},
      () => owner,
      async () => 'synthetic-key',
      'synthetic.sqlite',
    );
    const published = jest.fn();
    const request = new AbortController();
    await expect(read(now, request.signal, published)).resolves.toBe(
      'published',
    );
    const metric = published.mock.calls[0]![0].chart.metrics.bodyMass;
    const source = overviewComparisonSource(metric);
    expect(source?.members.map(member => member.id).sort()).toEqual(
      originals.sort(),
    );
    expect(open).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
    const result = await read.readComparisonSource(
      source!,
      request.signal,
      () => true,
    );
    expect(result.status).toBe('available');
    if (
      result.status !== 'available' ||
      result.document.sourceKind !== 'personal_record'
    )
      throw Error('Expected the real local source');
    expect(
      result.document.records.map(entry => entry.record.id).sort(),
    ).toEqual(originals);
    expect(open).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenCalledTimes(2);

    missedLock = true;
    await expect(
      read.readComparisonSource(source!, request.signal, () => true),
    ).resolves.toEqual({
      status: 'unavailable',
    });
    expect(open).toHaveBeenCalledTimes(3);
    missedLock = false;
    epoch = null;
    await expect(
      read.readComparisonSource(source!, request.signal, () => true),
    ).resolves.toEqual({
      status: 'unavailable',
    });
    expect(open).toHaveBeenCalledTimes(3);
    epoch = generation(3);
    retired = true;
    await expect(
      read.readComparisonSource(source!, request.signal, () => true),
    ).resolves.toEqual({
      status: 'unavailable',
    });
    expect(open).toHaveBeenCalledTimes(4);
    await expect(
      read.readComparisonSource(source!, request.signal, () => true),
    ).resolves.toEqual({
      status: 'unavailable',
    });
    expect(open).toHaveBeenCalledTimes(4);
  } finally {
    native.restore();
    AppState.currentState = phase;
    await file.close();
  }
});
