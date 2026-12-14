import { DatabaseSync } from 'node:sqlite';
import { writeReferenceDatabase } from '../../nutrition-reference/database.mjs';
import { compareEntries, refineRecord } from '../../nutrition-reference/refine.mjs';
import { DATASETS } from '../../nutrition-reference/sources.mjs';
import { createNutritionReferenceSearch } from '../../../apps/mobile/src/nutritionReference/nutritionReferenceSearch.ts';

const dataset = (id) => DATASETS.find((item) => item.id === id);

function syntheticEntries(foods) {
  return foods
    .map(
      ([kind, code, name, representative, values]) =>
        refineRecord(
          {
            식품코드: code,
            식품명: name,
            대표식품명: representative ?? '',
            데이터생성일자: '2026-11-30',
            ...values,
          },
          dataset(kind),
        ).entry,
    )
    .sort(compareEntries);
}

export function openNutritionSearchFixture(indexMode, foods) {
  const database = new DatabaseSync(':memory:');
  writeReferenceDatabase(database, syntheticEntries(foods), {
    indexMode,
    metadata: { dataVersion: 'kr-food-2026-12-01' },
  });
  const executor = {
    async execute(sql, parameters = []) {
      return { rows: database.prepare(sql).all(...parameters) };
    },
  };
  return createNutritionReferenceSearch(executor);
}
