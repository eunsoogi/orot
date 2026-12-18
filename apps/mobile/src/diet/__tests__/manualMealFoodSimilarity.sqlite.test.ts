import { buildManualNutritionCandidates } from '../../nutritionReference/manualNutritionReferenceCandidates';
import { searchMealFoods } from '../mealFoodSearch';
import { mealFoodSnapshot } from '../mealFoodSnapshot';
import {
  codes,
  compose,
  mega,
  tall,
  manualFoodReferenceFixture as fixture,
} from '../testSupport/manualFoodReferenceFixture';

test('manual reordering and short Korean typos use real catalog rows in both indexes', async () => {
  for (const mode of ['trigram', 'bigram']) {
    const f = await fixture(mode);
    try {
      expect(
        codes(await searchMealFoods(f.sources, '김찌찌개', 'dish')),
      ).toEqual(['soup']);
      expect(
        codes(await searchMealFoods(f.sources, '비빔밥 채소', 'dish')),
      ).toEqual(['rice']);
      expect(codes(await searchMealFoods(f.sources, '라뗴', 'all'))).toEqual([
        'latte',
      ]);
      expect(
        codes(await searchMealFoods(f.sources, '채소비빔밥', 'dish')),
      ).toEqual(['rice']);
      expect(
        codes(await searchMealFoods(f.sources, '김찌찌개', 'raw')),
      ).toEqual([]);
      expect(
        codes(await searchMealFoods(f.sources, '보라색우주기차', 'all')),
      ).toEqual([]);
    } finally {
      f.db.close();
    }
  }
});

test('keeps exact café ranking, protects a named producer and variant, and leaves source values unchanged', async () => {
  const f = await fixture();
  try {
    const exact = await f.ref.search('아이스 아메리카노');
    const combined = await searchMealFoods(
      f.sources,
      '아이스 아메리카노',
      'all',
    );
    expect(codes(combined).slice(0, exact.length)).toEqual(
      exact.map(result => result.code),
    );
    expect(codes(combined).slice(0, 4)).toEqual([
      'generic',
      compose,
      mega,
      tall,
    ]);
    const star = await searchMealFoods(
      f.sources,
      'Starbucks 아이스 아메리카누',
      'all',
    );
    expect(codes(star)).toEqual([tall, 'tall-equivalent']);
    const row = star.find(
      result => result.kind === 'public' && result.food.code === tall,
    );
    expect(row).toMatchObject({
      food: {
        match: 'similarity',
        manufacturer: '스타벅스',
        sourceName: 'synthetic-test',
        servingReference: '360ml',
        nutrientBasis: '100ml',
        nutrients: { energyKcal: 0, sodiumMg: null },
      },
    });
    expect(row && mealFoodSnapshot(row)).toMatchObject({
      servingUnit: 'ml',
      nutrientsPerServing: { energyKcal: 0, sodiumMg: null },
    });
    expect(
      codes(
        await searchMealFoods(
          f.sources,
          '합성회사 콜라 라임 제로',
          'processed',
        ),
      ),
    ).toEqual(['older-variant']);
    const pack = await searchMealFoods(
      f.sources,
      '펩씨 제로 라임',
      'processed',
    );
    expect(codes(pack)).toEqual(['pepsi-250', 'pepsi-500']);
    expect(
      pack.map(item => item.kind === 'public' && item.food.servingReference),
    ).toEqual(['250ml', '500ml']);
    expect(new Set(codes(combined)).size).toBe(codes(combined).length);
  } finally {
    f.db.close();
  }
});

test('bounds every new probe and uses public indexes; unsafe text never starts fuzzy SQL', async () => {
  const f = await fixture();
  try {
    for (const [term, product] of [
      ['스타벅스 아이스 아메리카누', '아이스아메리카누'],
      ['김찌찌개', '김찌찌개'],
    ]) {
      const query = buildManualNutritionCandidates(
        term,
        product,
        [],
        'trigram',
        undefined,
        '스타벅스',
        f.ref.manualKindIndexes,
      )!;
      const plans = f.db
        .prepare('EXPLAIN QUERY PLAN ' + query.sql)
        .all(...query.parameters);
      const details = plans.map(row => row.detail).join('\n');
      expect(details).toContain('VIRTUAL TABLE INDEX');
      expect(details).toContain('food_search_name');
      expect(details).toContain('INTEGER PRIMARY KEY');
      expect(details).toContain('food_manufacturer');
      expect(details).not.toMatch(/SCAN (?:f|food)(?:\b|$)/m);
      expect(query.sql.match(/LIMIT \?/g)?.length).toBeLessThanOrEqual(21);
      expect(
        f.db.prepare(query.sql).all(...query.parameters).length,
      ).toBeLessThanOrEqual(288);
    }
    f.execute.mockClear();
    expect(
      await f.search.searchSimilar?.('쌀', { limit: 10, keyword: [] }),
    ).toEqual([]);
    expect(
      await f.search.searchSimilar?.(' ! ', { limit: 10, keyword: [] }),
    ).toEqual([]);
    expect(f.execute).not.toHaveBeenCalled();
    const unindexed = await fixture('none');
    try {
      unindexed.execute.mockClear();
      expect(
        await unindexed.search.searchSimilar?.('김찌찌개', {
          limit: 10,
          keyword: [],
        }),
      ).toEqual([]);
      expect(unindexed.execute).not.toHaveBeenCalled();
    } finally {
      unindexed.db.close();
    }
  } finally {
    f.db.close();
  }
});

test('an aborted older search cannot append results or replace the newer query', async () => {
  const f = await fixture();
  try {
    const older = new AbortController();
    let release: () => void = () => {};
    let announce: () => void = () => {};
    const waiting = new Promise<void>(resolve => {
      release = resolve;
    });
    const reached = new Promise<void>(resolve => {
      announce = resolve;
    });
    jest.spyOn(f.search, 'searchSimilar').mockImplementationOnce(async () => {
      announce();
      await waiting;
      return f.ref.search('채소 비빔밥');
    });
    const pending = searchMealFoods(
      f.sources,
      '비빔밥 채소',
      'dish',
      older.signal,
    );
    await Promise.race([
      reached,
      pending.then(() => {
        throw new Error('Similarity query did not start');
      }),
    ]);
    older.abort();
    const later = await searchMealFoods(f.sources, '김치찌개', 'dish');
    release();
    expect(codes(later)).toEqual(['soup']);
    await expect(pending).resolves.toEqual([]);
    f.execute.mockClear();
    await expect(
      searchMealFoods(f.sources, '김찌찌개', 'all', older.signal),
    ).resolves.toEqual([]);
    expect(f.execute).not.toHaveBeenCalled();
  } finally {
    f.db.close();
  }
});
