import { AppState } from 'react-native';
import { installOverviewNativeSceneFixture } from './overviewNativeSceneFixture';
import { appStateHarness } from './overviewHealthPatternAppStateFixtures';
import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';

export type PatternRecords =
  | 'weight'
  | 'pressure'
  | 'sleep'
  | 'weekday-sleep'
  | 'weekdays'
  | 'daily'
  | 'dense';
export async function seedDensePatternObservations(
  repository: ReturnType<typeof createRecordRepository>,
  now: Date,
  segments: number,
  records: PatternRecords,
) {
  const dense = records === 'dense';
  const sleepOnly = records === 'sleep' || records === 'weekday-sleep';
  const weekdaySleep = records === 'weekdays' || records === 'weekday-sleep';
  const measured = dense ? 56 : 12;
  for (let day = 1; day <= measured; day++) {
    const sample = new Date(now);
    sample.setDate(now.getDate() - day);
    sample.setHours(12, 0, 0, 0);
    const at = sample.toISOString();
    for (const [kind, concept, unit, amount] of [
      ['weight', 'body_mass', 'kg', dense ? 65 + day / 10 : 70],
      ['systolic', 'blood pressure systolic', 'mmHg', dense ? 100 + day : 120],
      ['diastolic', 'blood pressure diastolic', 'mmHg', dense ? 60 + day : 75],
    ] as const) {
      if (sleepOnly || (records === 'weight' && kind !== 'weight')) continue;
      const point = healthObservation(kind + '-' + day, concept, at);
      await repository.put('health_observation', {
        ...point,
        provenance: {
          ...point.provenance,
          source: {
            ...point.provenance.source!,
            sourceIdentifier: kind === 'weight' ? 'test.scale' : 'test.cuff',
            productType: 'Synthetic device',
          },
        },
        value: { kind: 'quantity', unit, amount },
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
      });
    }
    if (records === 'weight' || records === 'pressure') continue;
    const bedtime = new Date(sample);
    bedtime.setDate(bedtime.getDate() - 1);
    bedtime.setHours(22, 0, 0, 0);
    // The sparse profile contains only Tuesday–Thursday wake dates. The
    // daily control differs only by including the other nights.
    if (weekdaySleep && ![2, 3, 4].includes(sample.getDay())) continue;
    const hours = !dense
      ? 7
      : sample.getDay() === 0 || sample.getDay() === 6
        ? 8
        : 6;
    for (let index = 0; index < segments; index++) {
      const from = new Date(
        bedtime.getTime() + (index * hours * 3_600_000) / segments,
      ).toISOString();
      const to = new Date(
        bedtime.getTime() + ((index + 1) * hours * 3_600_000) / segments,
      ).toISOString();
      const id = 'sleep-' + day + '-' + index;
      const row = healthObservation(
        id,
        'HKCategoryTypeIdentifierSleepAnalysis',
        from,
      );
      await repository.put('health_observation', {
        ...row,
        observationKind: 'other',
        effectiveAt: from,
        recordedAt: from,
        endedAt: to,
        ingestedAt: to,
        value: { kind: 'text', text: '3' },
        provenance: {
          ...row.provenance,
          origin: 'imported',
          sourceRecordIds: [id],
          source: {
            system: 'healthkit',
            sourceIdentifier: 'synthetic.watch',
            productType: 'watch',
          },
        },
      });
    }
  }
}

export function installDensePatternProtectedScene() {
  const appState = appStateHarness();
  let available = true;
  const native = installOverviewNativeSceneFixture({
    protectedDataAvailable: async () => available,
    // iOS names its generation only in front.
    encounterProtectedDataGeneration: async () =>
      available && AppState.currentState === 'active'
        ? 'a1b2c3d4-a1b2-a1b2-a1b2-123456789abc'
        : null,
  });
  return {
    setPhase: appState.set,
    lock: native.lock,
    unlock: native.unlock,
    setProtection(value: boolean) {
      available = value;
    },
    restoreScene() {
      native.restore();
      appState.restore();
    },
  };
}
