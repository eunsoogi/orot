import { buildManualNutritionCandidates } from '../../nutritionReference/manualNutritionReferenceCandidates';
import { searchMealFoods } from '../mealFoodSearch';
import {
  codes,
  food,
  manualFoodReferenceFixture as fixture,
  tall,
} from '../testSupport/manualFoodReferenceFixture';

test('a whole known café alias reaches its actual cold drink despite crowded generic rows', async () => {
  const f = await fixture('trigram', [
    ...Array.from({ length: 50 }, (_, i) =>
      food('earlier-maker-' + i, '샌드위치 바나나 ' + i, {
        company: '스타벅스',
      }),
    ),
    ...Array.from({ length: 60 }, (_, i) =>
      food('earlier-generic-' + i, '아이스 아메리카노 ' + i),
    ),
  ]);
  try {
    const results = await searchMealFoods(
      f.sources,
      '스타벅스 아이스 아메리카누',
      'all',
    );
    expect(codes(results)).toEqual([tall, 'tall-equivalent']);
    expect(
      results.every(
        row =>
          row.kind === 'public' &&
          row.food.manufacturer === '스타벅스' &&
          row.food.match === 'similarity',
      ),
    ).toBe(true);
    const market = await searchMealFoods(
      f.sources,
      '스타벅스 랩 아이스 아메리카누',
      'all',
    );
    expect(codes(market)).not.toContain(tall);
  } finally {
    f.db.close();
  }
});

test('a short label typo reaches source spellings without mixing a different retail variant', async () => {
  const f = await fixture('trigram', [
    food('catalog-lime-355', '펩시제로슈거라임향', {
      kind: 2,
      company: '롯데칠성음료(주)',
      serving: '355ml',
      basis: '100ml',
      kcal: 0,
    }),
    food('catalog-lime-210', '펩시제로슈거라임향', {
      kind: 2,
      company: '롯데칠성음료(주)',
      serving: '210ml',
      basis: '100ml',
      kcal: 0,
    }),
    food('different-caffeine', '펩시제로슈거라임향제로카페인', {
      kind: 2,
      company: '롯데칠성음료(주)',
    }),
    food('different-flavor', '펩시제로슈거레몬향', {
      kind: 2,
      company: '롯데칠성음료(주)',
    }),
  ]);
  try {
    const results = await searchMealFoods(
      f.sources,
      '펩씨 제로 라임',
      'processed',
    );
    expect(new Set(codes(results))).toEqual(
      new Set([
        'catalog-lime-355',
        'catalog-lime-210',
        'pepsi-250',
        'pepsi-500',
      ]),
    );
    const official = results.filter(
      item =>
        item.kind === 'public' && item.food.code.startsWith('catalog-lime'),
    );
    expect(
      official.map(
        item => item.kind === 'public' && item.food.servingReference,
      ),
    ).toEqual(['355ml', '210ml']);
    expect(
      official.every(
        item => item.kind === 'public' && item.food.nutrients.energyKcal === 0,
      ),
    ).toBe(true);
    const plan = buildManualNutritionCandidates(
      '갈비국 제로차',
      '갈비국제로차',
      [],
      'trigram',
      'processed',
      undefined,
      true,
      true,
    )!;
    expect(plan.parameters.length).toBeLessThan(999);
    expect(
      f.db
        .prepare('EXPLAIN QUERY PLAN ' + plan.sql)
        .all(...plan.parameters)
        .map(row => row.detail)
        .join('\n'),
    ).not.toMatch(/SCAN (?:f|food)(?:\b|$)/m);
  } finally {
    f.db.close();
  }
});

test('cancels a held corrected lookup without starting other probes', async () => {
  const f = await fixture();
  const request = new AbortController();
  let release!: () => void;
  let observed!: () => void;
  const entered = new Promise<void>(resolve => {
    observed = resolve;
  });
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  try {
    jest.spyOn(f.ref, 'search').mockImplementationOnce(async () => {
      observed();
      await held;
      return [];
    });
    f.execute.mockClear();
    const pending = f.search.searchSimilar?.('스타벅스 아이스 아메리카누', {
      keyword: [],
      limit: 8,
      signal: request.signal,
    })!;
    await Promise.race([
      entered,
      pending.then(() => {
        throw new Error('No corrected catalog lookup entered');
      }),
    ]);
    request.abort();
    release();
    await expect(pending).resolves.toEqual([]);
    expect(f.execute).not.toHaveBeenCalled();
  } finally {
    request.abort();
    release();
    f.db.close();
  }
});
