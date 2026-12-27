import type { createRecordRepository, SqlDatabase } from '@orot/storage';
import { insertMeal } from '@orot/storage';
import {
  food,
  mealWith,
  photo,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import { reportObservation } from './dailyReportFailureStageFixtures';
import { importedPatternProvenance } from './selectedPatternObservations';

/** Menu text no comparison, trace or model request may contain. */
export const privateMenuName = '합성 비공개 메뉴';

let photoCounter = 0;

/** One synthetic meal row with a made-up photo identity; no image exists. */
export function patternMeal(id: string, at: string, utcOffsetMinutes = 0) {
  photoCounter += 1;
  const photos = [
    photo(id, 0, `sha256:${photoCounter.toString(16).padStart(64, '0')}`, {
      capturedAt: at,
      utcOffsetMinutes,
    }),
  ];
  return {
    meal: {
      ...mealWith(id, photos),
      menuItems: [food({ name: privateMenuName })],
    },
    photos,
  };
}

export async function seedPatternMeal(
  database: SqlDatabase,
  id: string,
  at: string,
  utcOffsetMinutes = 0,
) {
  const { meal, photos } = patternMeal(id, at, utcOffsetMinutes);
  await insertMeal(database, meal, photos);
  return meal;
}

/** One complete synthetic night split evenly into sleep stage records. */
export async function seedPatternNight(
  repository: ReturnType<typeof createRecordRepository>,
  id: string,
  from: string,
  to: string,
  stages: readonly string[] = ['3', '4', '5'],
) {
  const start = Date.parse(from);
  const step = (Date.parse(to) - start) / stages.length;
  for (const [index, text] of stages.entries()) {
    const effectiveAt = new Date(start + index * step).toISOString();
    const endedAt = new Date(start + (index + 1) * step).toISOString();
    const member = `${id}-${index}`;
    await repository.put('health_observation', {
      ...reportObservation,
      id: member,
      concept: 'HKCategoryTypeIdentifierSleepAnalysis',
      observationKind: 'other',
      effectiveAt,
      recordedAt: effectiveAt,
      endedAt,
      ingestedAt: endedAt,
      value: { kind: 'text', text },
      provenance: importedPatternProvenance('synthetic.watch', member),
    });
  }
}
