import { installNativeModule } from '../../../../test-support/installNativeModule';
import { appStateHarness } from './overviewHealthPatternAppStateFixtures';
import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';

export async function seedDensePatternObservations(
  repository: ReturnType<typeof createRecordRepository>,
  now: Date,
  segments: number,
) {
  const measured = 56;
  for (let day = 1; day <= measured; day++) {
    const sample = new Date(now);
    sample.setDate(now.getDate() - day);
    sample.setHours(12, 0, 0, 0);
    const at = sample.toISOString();
    for (const [kind, concept, unit, amount] of [
      ['weight', 'body_mass', 'kg', 65 + day / 10],
      ['systolic', 'blood pressure systolic', 'mmHg', 100 + day],
      ['diastolic', 'blood pressure diastolic', 'mmHg', 60 + day],
    ] as const) {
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
    const bedtime = new Date(sample);
    bedtime.setDate(bedtime.getDate() - 1);
    bedtime.setHours(22, 0, 0, 0);
    const hours = sample.getDay() === 0 || sample.getDay() === 6 ? 8 : 6;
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
  const restoreNative = installNativeModule('ConversationExecutionModule', {
    protectedDataAvailable: async () => available,
    encounterProtectedDataGeneration: async () =>
      available ? 'a1b2c3d4-a1b2-a1b2-a1b2-123456789abc' : null,
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  });
  return {
    setProtection(value: boolean) {
      available = value;
    },
    restoreScene() {
      restoreNative();
      appState.restore();
    },
  };
}
