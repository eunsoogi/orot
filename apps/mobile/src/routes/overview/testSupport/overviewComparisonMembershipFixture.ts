import type { HealthObservation, ObservationValue } from '@orot/domain';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';

export async function seedOverviewComparisonMembership(database: SqlDatabase) {
  const repository = createRecordRepository(database);
  const date = (day: number, hour: number) =>
    new Date(2035, 0, 15 - day, hour).toISOString();
  const now = new Date(date(0, 12));
  const expected = {
    bodyMass: [] as string[],
    heartRate: [] as string[],
    workouts: [] as string[],
    sleep: [] as string[],
    bloodPressure: [] as string[],
    steps: [] as string[],
    sameTime: [] as string[],
  };
  const store = async (
    member: keyof typeof expected | undefined,
    id: string,
    concept: string,
    day: number,
    hour: number,
    value: ObservationValue,
    end = hour,
    sensor = 'preferred',
    sourceRecordIds = [id],
  ) => {
    const record: HealthObservation = {
      id,
      concept,
      effectiveAt: date(day, hour),
      endedAt: date(day, end),
      recordedAt: date(day, hour),
      ingestedAt: now.toISOString(),
      observationKind: concept === 'sleep' ? 'other' : 'measurement',
      value,
      provenance: {
        origin: 'imported',
        sourceRecordIds,
        source: {
          system: 'healthkit',
          sourceName: sensor,
          sourceIdentifier: sensor,
        },
      },
      reviewState: { status: 'unreviewed' },
    };
    await repository.put('health_observation', record);
    if (member) expected[member].push(id);
  };
  const quantity = (amount: number, unit: string) => ({
    kind: 'quantity' as const,
    amount,
    unit,
  });
  const stage = (text: string) => ({ kind: 'text' as const, text });
  for (let day = 1; day <= 14; day++) {
    const change = day <= 7 ? 10 : 0;
    await store(
      'bodyMass',
      'body-start-' + day,
      'body_mass',
      day,
      7,
      quantity(60 + change, 'kg'),
    );
    await store(
      'bodyMass',
      'body-last-' + day,
      'body_mass',
      day,
      8,
      quantity(61 + change, 'kg'),
    );
    // This sensor loses every daily winner. The comparison uses both rows of the winning sensor's mean.
    await store(
      undefined,
      'body-other-' + day,
      'body_mass',
      day,
      6,
      quantity(90, 'kg'),
      6,
      'other',
    );
    await store(
      'heartRate',
      'heart-start-' + day,
      'heart_rate',
      day,
      7,
      quantity(60 + change, 'count/min'),
    );
    await store(
      'heartRate',
      'heart-other-' + day,
      'heart_rate',
      day,
      8,
      quantity(80 + change, 'count/min'),
      8,
      'other',
    );
    await store(
      'workouts',
      'workout-' + day,
      'workout_duration',
      day,
      8,
      quantity(40 + change, 'min'),
      9,
    );
    await store(
      'sleep',
      'sleep-' + day,
      'sleep',
      day,
      0,
      stage('asleepCore'),
      change ? 7 : 6,
    );
    await store(undefined, 'awake-' + day, 'sleep', day, 8, stage('awake'), 9);
    await store(undefined, 'inbed-' + day, 'sleep', day, 0, stage('inBed'), 8);
    for (const component of ['systolic', 'diastolic'] as const) {
      const base = component === 'systolic' ? 120 : 80;
      await store(
        'bloodPressure',
        component + '-' + day,
        'blood pressure ' + component,
        day,
        8,
        quantity(base + change, 'mmHg'),
        8,
        'preferred',
        ['corr-' + day, component + '-sample-' + day],
      );
      // Identical duplicate device pairs lose canonical stable sensor preference.
      await store(
        undefined,
        'duplicate-' + component + '-' + day,
        'blood pressure ' + component,
        day,
        8,
        quantity(base + change, 'mmHg'),
        8,
        'zz-other',
        ['other-corr-' + day, component + '-other-' + day],
      );
    }
    await store(
      undefined,
      'orphan-' + day,
      'blood pressure systolic',
      day,
      10,
      quantity(170, 'mmHg'),
    );
  }
  // More Watch packets win the actual source ranking; exclude a losing overlapped packet.
  for (let day = 0; day <= 14; day++) {
    const prefix = 'step-watch-' + day;
    for (const [hour, amount] of [
      [7, 1000 + day * 20],
      [15, 2000],
    ] as const) {
      if (day === 0 && hour === 15) continue;
      const id = prefix + '-' + hour;
      await store(
        day > 0 ? 'steps' : undefined,
        id,
        'step_count',
        day,
        hour,
        quantity(amount, 'count'),
        hour + 1,
        'watch',
      );
      if (day <= 1 && hour === 7) expected.sameTime.push(id);
    }
    await store(
      undefined,
      'step-phone-' + day,
      'step_count',
      day,
      7,
      quantity(500, 'count'),
      8,
      'phone',
    );
  }
  return { now, expected };
}
