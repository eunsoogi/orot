import { createRecordRepository, runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../testSupport/localEvidenceTestSupport';
import { readHealthQuantityContext } from '../quantityQuery';
import { readHealthContextReport } from '../healthContextReport';
import { ensureHealthContextGeneration } from '../generation';
import { healthContextDays } from '../window';
import {
  mapCommonObservationSample,
  toCommonObservationRecord,
} from '../../../healthkit/commonObservations/mapper';
import { healthKitSample } from '../../../healthkit/commonObservations/testSupport';
import { evidenceQueryTerms } from '../../evidenceCandidateScope';

it('reads workouts as activity using SQLite and propagates deletion to records and retrieval', async () => {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    await ensureHealthContextGeneration(database);
    const repository = createRecordRepository(database);
    const mapped = mapCommonObservationSample(
      'workouts',
      healthKitSample('workouts', {
        startDate: '2026-10-04T10:00:00Z',
        endDate: '2026-10-04T12:00:00Z',
        value: 75,
      }),
    );
    if (mapped.status !== 'mapped')
      throw new Error('Expected synthetic workout');
    const record = toCommonObservationRecord(
      mapped.observation,
      '2026-10-04T13:00:00Z',
    );
    await repository.put('health_observation', record);
    const window = {
      fromInclusive: '2026-10-04T00:00:00Z',
      toExclusive: '2026-10-05T00:00:00Z',
      timeZone: 'UTC',
    };
    const days = healthContextDays(window);
    const read = () =>
      readHealthQuantityContext(database, days, undefined, 'activity');
    const readReport = () =>
      readHealthContextReport(database, window, ['activity']);
    const expected = [
      {
        concept: 'workout_duration',
        source: expect.stringMatching(/^com\.example\.watch:/u),
        unit: 'min',
        days: [{ date: '2026-10-04', sum: 75, samples: 1 }],
      },
    ];
    expect((await read()).series).toMatchObject(expected);
    expect((await readReport()).quantities).toMatchObject(expected);
    expect(
      (
        await readHealthQuantityContext(
          database,
          days,
          undefined,
          'measurements',
        )
      ).series,
    ).toEqual([]);
    const page = await repository.listHealthObservationPage(null, 10, {
      category: 'workouts',
      toInclusive: '2026-10-05T00:00:00Z',
    });
    expect(JSON.stringify(page)).toContain(record.id);
    expect(evidenceQueryTerms('최근 운동 기록')).toContain('workout_duration');
    await repository.delete('health_observation', record.id);
    expect((await read()).series).toEqual([]);
    expect((await readReport()).quantities).toEqual([]);
  } finally {
    close();
  }
});
