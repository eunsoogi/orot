import type { RecordRepository } from '@orot/storage';
import { healthKitSample } from '../../../healthkit/commonObservations/testSupport';
import {
  mapCommonObservationSample,
  toCommonObservationRecord,
} from '../../../healthkit/commonObservations/mapper';
import { openGeometry } from '../../../navigation/testSupport/navigationOpenGeometry';

export const recentSourceLayouts = [
  {
    label: 'compact',
    geometry: {
      windowBounds: { x: 0, y: 0, width: 320, height: 640 },
      safeAreaInsets: { top: 0, right: 0, bottom: 34, left: 0 },
      reservedRegionsSupported: false,
      reservedRegions: [],
      navigationSide: 'bottom',
    },
  },
  {
    label: 'expanded Duo',
    geometry: { ...openGeometry, navigationSide: 'right' },
  },
] as const;

export async function seedRecentComparisonSources(
  repository: RecordRepository,
) {
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  for (let day = 1; day <= 14; day++) {
    const start = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - day,
      7,
    ).toISOString();
    const end = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - day,
      7,
      1,
    ).toISOString();
    for (const [metric, value, sourceIdentifier, sourceProductType] of [
      ['bodyMass', day <= 7 ? 63 : 60, 'org.example.qa.scale', 'Scale0,1'],
      ['heartRate', day <= 7 ? 80 : 70, 'org.example.qa.watch', 'Watch0,1'],
    ] as const) {
      const result = mapCommonObservationSample(
        metric,
        healthKitSample(metric, {
          id: 'original-qa-' + metric + '-' + day,
          startDate: start,
          endDate: end,
          sourceIdentifier,
          sourceProductType,
          value,
        }),
      );
      if (result.status !== 'mapped')
        throw Error('Synthetic original was not admitted');
      await repository.put(
        'health_observation',
        toCommonObservationRecord(result.observation, now.toISOString()),
      );
    }
  }
  const originals = (await repository.list('health_observation')).filter(
    record => record.concept === 'body_mass',
  );
  return { now, originals };
}
