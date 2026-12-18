import { withManualNutritionSimilarity } from '../../nutritionReference/manualNutritionReferenceSearch';
import { createNutritionReferenceSearch } from '../../nutritionReference/nutritionReferenceSearch';
import { searchMealFoods } from '../mealFoodSearch';
import {
  codes,
  food,
  manualFoodReferenceFixture as fixture,
} from '../testSupport/manualFoodReferenceFixture';

test('allows Korean spelling recovery but not swapping one valid preparation for another', async () => {
  const f = await fixture('trigram', [
    food('mushroom-soup', '버섯국'),
    food('mushroom-soup-package', '버섯국 250ml', {
      kind: 2,
      serving: '250ml',
      basis: '100ml',
    }),
    food('bean-soup', '된장국'),
    food('kimbap', '김밥'),
  ]);
  try {
    expect(codes(await searchMealFoods(f.sources, '버섯죽', 'dish'))).toEqual(
      [],
    );
    expect(
      codes(await searchMealFoods(f.sources, '버섯죽', 'processed')),
    ).toEqual([]);

    expect(codes(await searchMealFoods(f.sources, '된장굳', 'dish'))).toEqual([
      'bean-soup',
    ]);
    expect(codes(await searchMealFoods(f.sources, '깁밥', 'dish'))).toEqual([
      'kimbap',
    ]);
  } finally {
    f.db.close();
  }
});

test('preserves a verified longer manufacturer and does not infer missing named producers', async () => {
  const f = await fixture('trigram', [
    food('star', '아이스 아메리카노', { company: '스타벅스', kind: 2 }),
    food('named-star', '스타벅스 아이스 아메리카노', {
      company: '스타벅스',
      kind: 2,
    }),
    food('star-lab', '아이스 아메리카노', { company: '스타벅스랩', kind: 2 }),
    food('other-milk', '딸기 요구르트', { company: '푸른섬', kind: 2 }),
  ]);
  try {
    for (const input of [
      '스타벅스랩 아이스 아메리카누',
      '스타벅스랩 아이스 아메리카노',
      '스타벅스 랩 아이스 아메리카누',
      '아이스 아메리카누 스타벅스 랩',
    ]) {
      expect(
        codes(await searchMealFoods(f.sources, input, 'processed')),
      ).toEqual(['star-lab']);
    }
    expect(
      codes(
        await searchMealFoods(f.sources, '푸른샘 딸기 요구르트', 'processed'),
      ),
    ).toEqual([]);
    expect(
      codes(
        await searchMealFoods(f.sources, '푸른섬 딸기 요구르트', 'processed'),
      ),
    ).toEqual(['other-milk']);
  } finally {
    f.db.close();
  }
});

test('early foreign-kind postings do not crowd out the real reordered result', async () => {
  const f = await fixture('trigram', [
    ...Array.from({ length: 240 }, (_, i) =>
      food('wrong-kind-' + i, '마늘 김치볶음밥 현미 조리 기준 ' + i),
    ),
    food('pack-rice', '마늘 현미 김치볶음밥', { company: '정석제조', kind: 2 }),
  ]);
  try {
    expect(
      codes(
        await searchMealFoods(f.sources, '김치볶음밥 현미 마늘', 'processed'),
      ),
    ).toEqual(['pack-rice']);
  } finally {
    f.db.close();
  }
});

test.each(['trigram', 'bigram'])(
  'older %s bundles remain eligible for bounded searches without category indexes',
  async mode => {
    const f = await fixture(mode, [food('bean-soup', '된장국')]);
    try {
      f.db.exec(
        "DELETE FROM metadata WHERE key = 'manualKindIndexes'; DROP INDEX food_kind_search_name; DROP INDEX food_manufacturer_kind",
      );
      const executor = { execute: f.execute };
      const legacy = await createNutritionReferenceSearch(executor);
      expect(legacy.manualKindIndexes).toBeUndefined();
      const sources = {
        ...f.sources,
        openReference: async () =>
          withManualNutritionSimilarity(executor, legacy),
      };
      expect(codes(await searchMealFoods(sources, '된장굳', 'dish'))).toEqual([
        'bean-soup',
      ]);
      expect(
        codes(await searchMealFoods(sources, '된장굳', 'processed')),
      ).toEqual([]);
    } finally {
      f.db.close();
    }
  },
);
